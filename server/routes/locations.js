const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT id, name, created_at FROM locations ORDER BY name').all());
});

router.post('/', requireRole('admin'), (req, res) => {
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (db.prepare('SELECT id FROM locations WHERE LOWER(name) = ?').get(name.toLowerCase())) {
    throw badRequest('Location already exists');
  }
  const { lastInsertRowid } = db.prepare('INSERT INTO locations (name) VALUES (?)').run(name);
  res.status(201).json(db.prepare('SELECT * FROM locations WHERE id = ?').get(lastInsertRowid));
});

router.patch('/:id', requireRole('admin'), (req, res) => {
  const id = toId(req.params.id);
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (!id || !db.prepare('SELECT id FROM locations WHERE id = ?').get(id)) throw notFound('Location not found');
  if (db.prepare('SELECT id FROM locations WHERE LOWER(name) = ? AND id != ?').get(name.toLowerCase(), id)) {
    throw badRequest('Location name already exists');
  }
  db.prepare('UPDATE locations SET name = ? WHERE id = ?').run(name, id);
  res.json(db.prepare('SELECT * FROM locations WHERE id = ?').get(id));
});

const deleteLocation = db.transaction((id) => {
  db.prepare('DELETE FROM places WHERE location_id = ?').run(id);
  return db.prepare('DELETE FROM locations WHERE id = ?').run(id).changes;
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw notFound('Location not found');
  const devices = db.prepare('SELECT COUNT(*) AS c FROM devices d JOIN places p ON d.place_id = p.id WHERE p.location_id = ?').get(id).c;
  if (devices > 0) throw badRequest('Cannot delete location: some places have devices');
  const users = db.prepare('SELECT COUNT(*) AS c FROM users WHERE location_id = ?').get(id).c;
  if (users > 0) throw badRequest('Cannot delete location: users are assigned to it');
  if (deleteLocation(id) === 0) throw notFound('Location not found');
  res.status(204).send();
});

module.exports = router;
