const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
const CATEGORIES = ['main', 'dependent', 'network', 'other'];

/** Category is optional; unknown values are rejected instead of silently ignored. */
function readCategory(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!CATEGORIES.includes(value)) throw badRequest(`category must be one of: ${CATEGORIES.join(', ')}`);
  return value;
}
router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json(await db.all('SELECT id, name, category, icon FROM device_types ORDER BY name'));
});

router.post('/', requireRole('admin', 'provider'), async (req, res) => {
  const name = cleanText(req.body?.name, 'Name', 50)?.toLowerCase();
  if (!name) throw badRequest('Name is required');
  if (await db.get('SELECT id FROM device_types WHERE LOWER(name) = ?', name)) throw badRequest('Device type already exists');
  const category = readCategory(req.body?.category) || 'other';
  const lastInsertRowid = await db.insert('INSERT INTO device_types (name, category) VALUES (?, ?)', name, category);
  res.status(201).json(await db.get('SELECT * FROM device_types WHERE id = ?', lastInsertRowid));
});

router.put('/:id', requireRole('admin', 'provider'), async (req, res) => {
  const id = toId(req.params.id);
  const name = cleanText(req.body?.name, 'Name', 50)?.toLowerCase();
  if (!name) throw badRequest('Name is required');
  if (!id || !await db.get('SELECT id FROM device_types WHERE id = ?', id)) throw notFound('Device type not found');
  if (await db.get('SELECT id FROM device_types WHERE LOWER(name) = ? AND id != ?', name, id)) {
    throw badRequest('Device type already exists');
  }
  const category = readCategory(req.body?.category);
  const old = await db.get('SELECT name FROM device_types WHERE id = ?', id);
  await db.tx(async () => {
    await db.run('UPDATE device_types SET name = ?, category = COALESCE(?, category) WHERE id = ?', name, category ?? null, id);
    // Devices store the type by name: keep them pointing at the renamed type.
    if (old.name !== name) await db.run('UPDATE devices SET type = ? WHERE type = ?', name, old.name);
  });
  res.json(await db.get('SELECT * FROM device_types WHERE id = ?', id));
});

router.delete('/:id', requireRole('admin', 'provider'), async (req, res) => {
  const id = toId(req.params.id);
  if (!id || (await db.run('DELETE FROM device_types WHERE id = ?', id)).changes === 0) {
    throw notFound('Device type not found');
  }
  res.status(204).send();
});

module.exports = router;
