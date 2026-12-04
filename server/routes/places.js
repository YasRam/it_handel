const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { canAccessLocation } = require('../lib/access');
const { requireAuth, requireWriter } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const getPlace = (id) => db.prepare('SELECT * FROM places WHERE id = ?').get(id);

router.get('/', (req, res) => {
  let lid = toId(req.query.location_id);
  if (req.user.role === 'admin' && !lid) {
    return res.json(db.prepare('SELECT id, location_id, name, created_at FROM places ORDER BY location_id, name').all());
  }
  if (!lid && req.user.location_id) lid = req.user.location_id;
  if (!lid) throw badRequest('location_id is required');
  if (!canAccessLocation(req.user, lid)) throw forbidden('Access denied to this location');
  res.json(db.prepare('SELECT id, location_id, name, created_at FROM places WHERE location_id = ? ORDER BY name').all(lid));
});

router.post('/', requireWriter, (req, res) => {
  const lid = toId(req.body?.location_id);
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!lid || !name) throw badRequest('Location and name are required');
  if (!canAccessLocation(req.user, lid)) throw forbidden('Access denied to this location');
  if (!db.prepare('SELECT id FROM locations WHERE id = ?').get(lid)) throw notFound('Location not found');
  if (db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ?').get(lid, name.toLowerCase())) {
    throw badRequest('Place already exists in this location');
  }
  const { lastInsertRowid } = db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)').run(lid, name);
  res.status(201).json(getPlace(lastInsertRowid));
});

router.patch('/:id', requireWriter, (req, res) => {
  const id = toId(req.params.id);
  const place = id && getPlace(id);
  if (!place) throw notFound('Place not found');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden();
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ? AND id != ?').get(place.location_id, name.toLowerCase(), id)) {
    throw badRequest('Place name already exists in this location');
  }
  db.prepare('UPDATE places SET name = ? WHERE id = ?').run(name, id);
  res.json(getPlace(id));
});

router.delete('/:id', requireWriter, (req, res) => {
  const id = toId(req.params.id);
  const place = id && getPlace(id);
  if (!place) throw notFound('Place not found');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden();
  if (db.prepare('SELECT COUNT(*) AS c FROM devices WHERE place_id = ?').get(id).c > 0) {
    throw badRequest('Cannot delete place: it has devices. Move or remove devices first.');
  }
  db.prepare('DELETE FROM places WHERE id = ?').run(id);
  res.status(204).send();
});

module.exports = router;
