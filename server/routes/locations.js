const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json(await db.all('SELECT id, name, created_at FROM locations ORDER BY name'));
});

router.post('/', requireRole('admin'), async (req, res) => {
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (await db.get('SELECT id FROM locations WHERE LOWER(name) = ?', name.toLowerCase())) {
    throw badRequest('Location already exists');
  }
  const lastInsertRowid = await db.insert('INSERT INTO locations (name) VALUES (?)', name);
  res.status(201).json(await db.get('SELECT * FROM locations WHERE id = ?', lastInsertRowid));
});

router.patch('/:id', requireRole('admin'), async (req, res) => {
  const id = toId(req.params.id);
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (!id || !await db.get('SELECT id FROM locations WHERE id = ?', id)) throw notFound('Location not found');
  if (await db.get('SELECT id FROM locations WHERE LOWER(name) = ? AND id != ?', name.toLowerCase(), id)) {
    throw badRequest('Location name already exists');
  }
  await db.run('UPDATE locations SET name = ? WHERE id = ?', name, id);
  res.json(await db.get('SELECT * FROM locations WHERE id = ?', id));
});

// Places, their maps and the location's component inventory go with it (ON DELETE CASCADE).
const deleteLocation = async (id) => (await db.run('DELETE FROM locations WHERE id = ?', id)).changes;

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw notFound('Location not found');
  const devices = (await db.get('SELECT COUNT(*) AS c FROM devices d JOIN places p ON d.place_id = p.id WHERE p.location_id = ?', id)).c;
  if (devices > 0) throw badRequest('Cannot delete location: some places have devices');
  const users = (await db.get('SELECT COUNT(*) AS c FROM users WHERE location_id = ?', id)).c;
  if (users > 0) throw badRequest('Cannot delete location: users are assigned to it');
  if (await deleteLocation(id) === 0) throw notFound('Location not found');
  res.status(204).send();
});

module.exports = router;
