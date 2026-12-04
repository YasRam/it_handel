const express = require('express');
const db = require('../db');
const config = require('../config');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { canAccessLocation, canAccessDevice, deviceLocationId } = require('../lib/access');
const { logActivity } = require('../lib/activity');
const { decommissionDevice } = require('../lib/decommission');
const { requireAuth, requireRole, requireWriter } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];

const deviceWithPlace = `
  SELECT d.id, d.type, d.model, d.serial_number, d.user, d.status, d.location, d.purchase_date, d.notes,
         d.place_id, d.technical_condition, d.reason_for_decommissioning, d.decommissioning_date, d.created_at,
         p.name AS place_name, p.location_id, l.name AS location_name
  FROM devices d
  LEFT JOIN places p ON d.place_id = p.id
  LEFT JOIN locations l ON p.location_id = l.id
`;
const getDevice = (id) => db.prepare(`${deviceWithPlace} WHERE d.id = ?`).get(id);
const getRawDevice = (id) => db.prepare('SELECT * FROM devices WHERE id = ?').get(id);

/** Reads and validates the editable device fields from a body. Missing fields stay undefined. */
function readDeviceFields(body = {}) {
  const pick = (key, label, max) => (body[key] === undefined ? undefined : cleanText(body[key], label, max));
  return {
    type: pick('type', 'Type', 50),
    model: pick('model', 'Model', 200),
    serial_number: pick('serial_number', 'Serial number', 200),
    user: pick('user', 'User', 200),
    location: pick('location', 'Location', 200),
    purchase_date: pick('purchase_date', 'Purchase date', 50),
    notes: pick('notes', 'Notes', 2000),
    status: body.status,
  };
}

/** Loads a place and checks the current user may put devices there. */
function resolvePlace(user, placeId) {
  const place = db.prepare('SELECT * FROM places WHERE id = ?').get(placeId);
  if (!place) throw badRequest('Invalid place');
  if (!canAccessLocation(user, place.location_id)) throw forbidden('Access denied to this place');
  return place;
}

function loadAccessibleDevice(req) {
  const id = toId(req.params.id);
  const device = id && getRawDevice(id);
  if (!device) throw notFound('Device not found');
  if (!canAccessDevice(req.user, device)) throw forbidden();
  return device;
}

router.get('/', (req, res) => {
  const { role, location_id: myLoc } = req.user;
  let devices = [];
  if (role === 'admin') {
    const lid = toId(req.query.location_id);
    devices = lid
      ? db.prepare(`${deviceWithPlace} WHERE p.location_id = ? ORDER BY d.id`).all(lid)
      : db.prepare(`${deviceWithPlace} ORDER BY d.id`).all();
  } else if (myLoc) {
    const placeId = toId(req.query.place_id);
    devices = placeId
      ? db.prepare(`${deviceWithPlace} WHERE p.location_id = ? AND d.place_id = ? ORDER BY d.id`).all(myLoc, placeId)
      : db.prepare(`${deviceWithPlace} WHERE p.location_id = ? ORDER BY d.id`).all(myLoc);
  }
  res.json(devices);
});

router.get('/:id', (req, res) => {
  const device = loadAccessibleDevice(req);
  res.json(getDevice(device.id));
});

router.post('/', requireWriter, (req, res) => {
  const f = readDeviceFields(req.body);
  if (!f.type) throw badRequest('Type is required');
  const placeId = optionalId(req.body?.place_id, 'place');
  if (placeId) resolvePlace(req.user, placeId);
  else if (req.user.role !== 'admin') throw badRequest('Place is required');
  const status = DEVICE_STATUSES.includes(f.status) ? f.status : 'active';

  const { lastInsertRowid } = db.prepare(`
    INSERT INTO devices (type, model, serial_number, user, status, location, purchase_date, notes, place_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(f.type, f.model ?? null, f.serial_number ?? null, f.user ?? null, status,
    f.location ?? null, f.purchase_date ?? null, f.notes ?? null, placeId);

  const device = getDevice(lastInsertRowid);
  logActivity(req.user.id, 'create', 'device', device.id, device.location_id, { type: device.type });
  res.status(201).json(device);
});

router.put('/:id', requireWriter, (req, res) => {
  const existing = loadAccessibleDevice(req);
  const f = readDeviceFields(req.body);
  const type = f.type !== undefined ? f.type : existing.type;
  if (!type) throw badRequest('Type is required');

  let placeId = existing.place_id;
  if (req.body?.place_id !== undefined) {
    placeId = optionalId(req.body.place_id, 'place');
    if (placeId) resolvePlace(req.user, placeId);
    else if (req.user.role !== 'admin') throw badRequest('Place is required');
  }
  const keep = (key) => (f[key] !== undefined ? f[key] : existing[key]);

  db.prepare(`
    UPDATE devices SET type = ?, model = ?, serial_number = ?, user = ?, status = ?,
      location = ?, purchase_date = ?, notes = ?, place_id = ? WHERE id = ?
  `).run(type, keep('model'), keep('serial_number'), keep('user'),
    DEVICE_STATUSES.includes(f.status) ? f.status : existing.status,
    keep('location'), keep('purchase_date'), keep('notes'), placeId, existing.id);

  const device = getDevice(existing.id);
  logActivity(req.user.id, 'update', 'device', existing.id, device.location_id);
  res.json(device);
});

router.patch('/:id/status', requireWriter, (req, res) => {
  const { status } = req.body || {};
  if (!DEVICE_STATUSES.includes(status)) {
    throw badRequest(`status must be one of: ${DEVICE_STATUSES.join(', ')}`);
  }
  const device = loadAccessibleDevice(req);
  db.prepare('UPDATE devices SET status = ? WHERE id = ?').run(status, device.id);
  logActivity(req.user.id, 'update', 'device', device.id, deviceLocationId(device), { status });
  res.json(getDevice(device.id));
});

router.patch('/:id/place', requireWriter, (req, res) => {
  const placeId = toId(req.body?.place_id);
  if (!placeId) throw badRequest('place_id is required');
  const device = loadAccessibleDevice(req);
  const newPlace = db.prepare('SELECT * FROM places WHERE id = ?').get(placeId);
  if (!newPlace) throw badRequest('Place not found');
  if (!canAccessLocation(req.user, newPlace.location_id)) {
    throw forbidden('Cannot move device to a place outside your location');
  }
  const oldLocId = deviceLocationId(device);
  db.prepare('UPDATE devices SET place_id = ? WHERE id = ?').run(newPlace.id, device.id);
  const locName = (lid) => (lid ? db.prepare('SELECT name FROM locations WHERE id = ?').get(lid)?.name : null);
  logActivity(req.user.id, 'move', 'device', device.id, newPlace.location_id, {
    from_location: locName(oldLocId),
    to_location: locName(newPlace.location_id),
    to_place: newPlace.name,
  });
  res.json(getDevice(device.id));
});

const deleteDevice = db.transaction((id) => {
  db.prepare("UPDATE decommission_requests SET status = 'cancelled' WHERE device_id = ? AND status = 'pending'").run(id);
  return db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes;
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const id = toId(req.params.id);
  const device = id && getRawDevice(id);
  if (!device || deleteDevice(id) === 0) throw notFound('Device not found');
  logActivity(req.user.id, 'delete', 'device', id, deviceLocationId(device));
  res.status(204).send();
});

// Admin: direct decommission (no request needed).
router.patch('/:id/decommission', requireRole('admin'), (req, res) => {
  const id = toId(req.params.id);
  const device = id && getRawDevice(id);
  if (!device) throw notFound('Device not found');
  const body = req.body || {};
  const info = {
    technical_condition: cleanText(body.technical_condition, 'Technical condition', 1000),
    reason_for_decommissioning: cleanText(body.reason_for_decommissioning, 'Reason', 1000),
    decommissioning_date: cleanText(body.decommissioning_date, 'Date', 50),
  };
  res.json(decommissionDevice(device, info, req.user.id));
});

// Bulk import (Excel). All rows are validated first, then inserted in one transaction.
router.post('/bulk', requireWriter, (req, res) => {
  const rows = req.body?.devices;
  if (!Array.isArray(rows) || rows.length === 0) throw badRequest('Devices array is required');
  if (rows.length > config.maxBulkDevices) throw badRequest(`At most ${config.maxBulkDevices} devices per import`);

  const { role, location_id: myLoc } = req.user;
  const isAdmin = role === 'admin';
  const defaultPlaceId = !isAdmin && myLoc
    ? db.prepare('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1').get(myLoc)?.id || null
    : null;
  const placeByName = db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = LOWER(?) LIMIT 1');

  const prepared = [];
  rows.forEach((raw, index) => {
    const rowLabel = `Row ${index + 1}`;
    if (!raw || typeof raw !== 'object') throw badRequest(`${rowLabel}: invalid row`);
    let f;
    try {
      f = readDeviceFields(raw);
    } catch (e) {
      throw badRequest(`${rowLabel}: ${e.message}`);
    }
    if (!f.type) return; // rows without a type are skipped, as before

    let placeId = toId(raw.place_id);
    if (raw.place_id !== undefined && raw.place_id !== null && raw.place_id !== '' && !placeId) {
      throw badRequest(`${rowLabel}: invalid place_id`);
    }
    if (placeId) {
      const place = db.prepare('SELECT location_id FROM places WHERE id = ?').get(placeId);
      if (!place) throw badRequest(`${rowLabel}: place not found`);
      if (!canAccessLocation(req.user, place.location_id)) throw forbidden(`${rowLabel}: access denied to this place`);
    } else if (!isAdmin) {
      placeId = (f.location && myLoc && placeByName.get(myLoc, f.location)?.id) || defaultPlaceId;
      if (!placeId) throw badRequest('No place available in your location. Create a place first.');
    }
    prepared.push({ ...f, status: DEVICE_STATUSES.includes(f.status) ? f.status : 'active', placeId });
  });

  const insert = db.prepare(`
    INSERT INTO devices (type, model, serial_number, user, status, location, purchase_date, notes, place_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const created = db.transaction(() => prepared.map((d) => {
    const { lastInsertRowid } = insert.run(d.type, d.model ?? null, d.serial_number ?? null, d.user ?? null,
      d.status, d.location ?? null, d.purchase_date ?? null, d.notes ?? null, d.placeId);
    return getRawDevice(lastInsertRowid);
  }))();

  logActivity(req.user.id, 'import', 'device', null, isAdmin ? null : myLoc, { count: created.length });
  res.status(201).json({ created: created.length, devices: created });
});

module.exports = router;
