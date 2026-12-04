const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT id, name FROM device_types ORDER BY name').all());
});

router.post('/', requireRole('admin', 'provider'), (req, res) => {
  const name = cleanText(req.body?.name, 'Name', 50)?.toLowerCase();
  if (!name) throw badRequest('Name is required');
  if (db.prepare('SELECT id FROM device_types WHERE LOWER(name) = ?').get(name)) throw badRequest('Device type already exists');
  const { lastInsertRowid } = db.prepare('INSERT INTO device_types (name) VALUES (?)').run(name);
  res.status(201).json(db.prepare('SELECT * FROM device_types WHERE id = ?').get(lastInsertRowid));
});

router.put('/:id', requireRole('admin', 'provider'), (req, res) => {
  const id = toId(req.params.id);
  const name = cleanText(req.body?.name, 'Name', 50)?.toLowerCase();
  if (!name) throw badRequest('Name is required');
  if (!id || !db.prepare('SELECT id FROM device_types WHERE id = ?').get(id)) throw notFound('Device type not found');
  if (db.prepare('SELECT id FROM device_types WHERE LOWER(name) = ? AND id != ?').get(name, id)) {
    throw badRequest('Device type already exists');
  }
  db.prepare('UPDATE device_types SET name = ? WHERE id = ?').run(name, id);
  res.json(db.prepare('SELECT * FROM device_types WHERE id = ?').get(id));
});

router.delete('/:id', requireRole('admin', 'provider'), (req, res) => {
  const id = toId(req.params.id);
  if (!id || db.prepare('DELETE FROM device_types WHERE id = ?').run(id).changes === 0) {
    throw notFound('Device type not found');
  }
  res.status(204).send();
});

module.exports = router;
