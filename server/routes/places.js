const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, cleanText } = require('../lib/http');
const { canAccessLocation } = require('../lib/access');
const { requireAuth, requireWriter } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const getPlace = async (id) => await db.get('SELECT * FROM places WHERE id = ?', id);

router.get('/', async (req, res) => {
  let lid = toId(req.query.location_id);
  if (req.user.role === 'admin' && !lid) {
    return res.json(await db.all('SELECT id, location_id, name, created_at FROM places ORDER BY location_id, name'));
  }
  if (!lid && req.user.location_id) lid = req.user.location_id;
  if (!lid) throw badRequest('location_id is required');
  if (!canAccessLocation(req.user, lid)) throw forbidden('Access denied to this location');
  res.json(await db.all('SELECT id, location_id, name, created_at FROM places WHERE location_id = ? ORDER BY name', lid));
});

router.post('/', requireWriter, async (req, res) => {
  const lid = toId(req.body?.location_id);
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!lid || !name) throw badRequest('Location and name are required');
  if (!canAccessLocation(req.user, lid)) throw forbidden('Access denied to this location');
  if (!await db.get('SELECT id FROM locations WHERE id = ?', lid)) throw notFound('Location not found');
  if (await db.get('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ?', lid, name.toLowerCase())) {
    throw badRequest('Place already exists in this location');
  }
  const lastInsertRowid = await db.insert('INSERT INTO places (location_id, name) VALUES (?, ?)', lid, name);
  res.status(201).json(await getPlace(lastInsertRowid));
});

router.patch('/:id', requireWriter, async (req, res) => {
  const id = toId(req.params.id);
  const place = id && await getPlace(id);
  if (!place) throw notFound('Place not found');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden();
  const name = cleanText(req.body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  if (await db.get('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ? AND id != ?', place.location_id, name.toLowerCase(), id)) {
    throw badRequest('Place name already exists in this location');
  }
  await db.run('UPDATE places SET name = ? WHERE id = ?', name, id);
  res.json(await getPlace(id));
});

router.delete('/:id', requireWriter, async (req, res) => {
  const id = toId(req.params.id);
  const place = id && await getPlace(id);
  if (!place) throw notFound('Place not found');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden();
  if ((await db.get('SELECT COUNT(*) AS c FROM devices WHERE place_id = ?', id)).c > 0) {
    throw badRequest('Cannot delete place: it has devices. Move or remove devices first.');
  }
  await db.run('DELETE FROM places WHERE id = ?', id);
  res.status(204).send();
});

module.exports = router;
