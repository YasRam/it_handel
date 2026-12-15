const express = require('express');
const db = require('../db');
const config = require('../config');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { canAccessLocation, canAccessDevice, deviceLocationId } = require('../lib/access');
const { logActivity } = require('../lib/activity');
const { fieldsOfType, readFieldValues, saveFieldValues } = require('../lib/typeFields');
const { locationsWith, inList, can } = require('../lib/permissions');
const { decommissionDevice } = require('../lib/decommission');
const { requireAuth, requireWriter } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];

const deviceWithPlace = `
  SELECT d.id, d.type, d.label, d.model, d.serial_number, d.user, d.status, d.location, d.purchase_date, d.notes,
         d.place_id, d.technical_condition, d.reason_for_decommissioning, d.decommissioning_date, d.created_at,
         p.name AS place_name, p.location_id, l.name AS location_name
  FROM devices d
  LEFT JOIN places p ON d.place_id = p.id
  LEFT JOIN locations l ON p.location_id = l.id
`;
/** Adds `specs` ({ key: value }) to each device: the values of its type's extra fields and other specs. */
async function withSpecs(devices) {
  if (!devices.length) return devices;
  const ids = devices.map((d) => d.id);
  const rows = await db.all(`SELECT device_id, key, value FROM device_specs WHERE device_id IN (${ids.map(() => '?').join(',')}) ORDER BY position, id`, ...ids);
  const by = {};
  rows.forEach((r) => { (by[r.device_id] ||= {})[r.key] = r.value; });
  return devices.map((d) => ({ ...d, specs: by[d.id] || {} }));
}
const getDevice = async (id) => (await withSpecs([await db.get(`${deviceWithPlace} WHERE d.id = ?`, id)]))[0];
const getRawDevice = async (id) => await db.get('SELECT * FROM devices WHERE id = ?', id);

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
async function resolvePlace(user, placeId) {
  const place = await db.get('SELECT * FROM places WHERE id = ?', placeId);
  if (!place) throw badRequest('Invalid place');
  if (!canAccessLocation(user, place.location_id)) throw forbidden('Access denied to this place');
  return place;
}

async function loadAccessibleDevice(req) {
  const id = toId(req.params.id);
  const device = id && await getRawDevice(id);
  if (!device) throw notFound('Device not found');
  if (!await canAccessDevice(req.user, device)) throw forbidden();
  return device;
}

router.get('/', async (req, res) => {
  // Devices in every location where the user may see devices (all for admins), optionally narrowed.
  const where = [];
  const params = [];
  const allowed = locationsWith(req.user, 'devices.view');
  if (allowed) {
    const f = inList('p.location_id', allowed);
    where.push(f.sql);
    params.push(...f.params);
  }
  const lid = toId(req.query.location_id);
  if (lid) { where.push('p.location_id = ?'); params.push(lid); }
  const placeId = toId(req.query.place_id);
  if (placeId) { where.push('d.place_id = ?'); params.push(placeId); }
  const devices = await db.all(`${deviceWithPlace} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY d.id`, ...params);
  res.json(await withSpecs(devices));
});

router.get('/:id', async (req, res) => {
  const device = await loadAccessibleDevice(req);
  res.json(await getDevice(device.id));
});

router.post('/', requireWriter, async (req, res) => {
  const f = readDeviceFields(req.body);
  if (!f.type) throw badRequest('Type is required');
  const placeId = optionalId(req.body?.place_id, 'place');
  if (placeId) await resolvePlace(req.user, placeId);
  else if (req.user.role !== 'admin') throw badRequest('Place is required');
  const status = DEVICE_STATUSES.includes(f.status) ? f.status : 'active';
  const values = readFieldValues(await fieldsOfType(f.type), req.body?.fields);

  const lastInsertRowid = await db.tx(async () => {
    const newId = await db.insert(`
      INSERT INTO devices (type, model, serial_number, "user", status, location, purchase_date, notes, place_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, f.type, f.model ?? null, f.serial_number ?? null, f.user ?? null, status,
      f.location ?? null, f.purchase_date ?? null, f.notes ?? null, placeId);
    await saveFieldValues(newId, values);
    return newId;
  });

  const device = await getDevice(lastInsertRowid);
  await logActivity(req.user.id, 'create', 'device', device.id, device.location_id, { type: device.type });
  res.status(201).json(device);
});

router.put('/:id', requireWriter, async (req, res) => {
  const existing = await loadAccessibleDevice(req);
  const f = readDeviceFields(req.body);
  const type = f.type !== undefined ? f.type : existing.type;
  if (!type) throw badRequest('Type is required');

  let placeId = existing.place_id;
  if (req.body?.place_id !== undefined) {
    placeId = optionalId(req.body.place_id, 'place');
    if (placeId) await resolvePlace(req.user, placeId);
    else if (req.user.role !== 'admin') throw badRequest('Place is required');
  }
  const keep = (key) => (f[key] !== undefined ? f[key] : existing[key]);
  // Only the extra fields that were sent are checked and saved; a type change re-checks required ones.
  const values = readFieldValues(await fieldsOfType(type), req.body?.fields, { partial: type === existing.type });

  await db.tx(async () => {
    await db.run(`
      UPDATE devices SET type = ?, model = ?, serial_number = ?, "user" = ?, status = ?,
        location = ?, purchase_date = ?, notes = ?, place_id = ? WHERE id = ?
    `, type, keep('model'), keep('serial_number'), keep('user'),
      DEVICE_STATUSES.includes(f.status) ? f.status : existing.status,
      keep('location'), keep('purchase_date'), keep('notes'), placeId, existing.id);
    await saveFieldValues(existing.id, values);
  });

  const device = await getDevice(existing.id);
  await logActivity(req.user.id, 'update', 'device', existing.id, device.location_id);
  res.json(device);
});

router.patch('/:id/status', requireWriter, async (req, res) => {
  const { status } = req.body || {};
  if (!DEVICE_STATUSES.includes(status)) {
    throw badRequest(`status must be one of: ${DEVICE_STATUSES.join(', ')}`);
  }
  const device = await loadAccessibleDevice(req);
  await db.run('UPDATE devices SET status = ? WHERE id = ?', status, device.id);
  await logActivity(req.user.id, 'update', 'device', device.id, await deviceLocationId(device), { status });
  res.json(await getDevice(device.id));
});

router.patch('/:id/place', requireWriter, async (req, res) => {
  const placeId = toId(req.body?.place_id);
  if (!placeId) throw badRequest('place_id is required');
  const device = await loadAccessibleDevice(req);
  const newPlace = await db.get('SELECT * FROM places WHERE id = ?', placeId);
  if (!newPlace) throw badRequest('Place not found');
  if (!canAccessLocation(req.user, newPlace.location_id)) {
    throw forbidden('Cannot move device to a place outside your location');
  }
  const oldLocId = await deviceLocationId(device);
  await db.run('UPDATE devices SET place_id = ? WHERE id = ?', newPlace.id, device.id);
  const locName = async (lid) => (lid ? (await db.get('SELECT name FROM locations WHERE id = ?', lid))?.name : null);
  await logActivity(req.user.id, 'move', 'device', device.id, newPlace.location_id, {
    from_location: await locName(oldLocId),
    to_location: await locName(newPlace.location_id),
    to_place: newPlace.name,
  });
  res.json(await getDevice(device.id));
});

const deleteDevice = (id) => db.tx(async () => {
  await db.run("UPDATE decommission_requests SET status = 'cancelled' WHERE device_id = ? AND status = 'pending'", id);
  return (await db.run('DELETE FROM devices WHERE id = ?', id)).changes;
});

router.delete('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const device = id && await getRawDevice(id);
  if (!device) throw notFound('Device not found');
  if (!await canAccessDevice(req.user, device)) throw forbidden();
  if (await deleteDevice(id) === 0) throw notFound('Device not found');
  await logActivity(req.user.id, 'delete', 'device', id, await deviceLocationId(device));
  res.status(204).send();
});

// Admin: direct decommission (no request needed).
router.patch('/:id/decommission', async (req, res) => {
  const id = toId(req.params.id);
  const device = id && await getRawDevice(id);
  if (!device) throw notFound('Device not found');
  // Decommissioning without a request: needs both approving requests and deleting devices there.
  const lid = await deviceLocationId(device);
  if (!can(req.user, 'requests.approve', lid) || !can(req.user, 'devices.delete', lid)) throw forbidden('Insufficient permissions');
  const body = req.body || {};
  const info = {
    technical_condition: cleanText(body.technical_condition, 'Technical condition', 1000),
    reason_for_decommissioning: cleanText(body.reason_for_decommissioning, 'Reason', 1000),
    decommissioning_date: cleanText(body.decommissioning_date, 'Date', 50),
  };
  res.json(await decommissionDevice(device, info, req.user.id));
});

// Bulk import (Excel). All rows are validated first, then inserted in one transaction.
router.post('/bulk', requireWriter, async (req, res) => {
  const rows = req.body?.devices;
  if (!Array.isArray(rows) || rows.length === 0) throw badRequest('Devices array is required');
  if (rows.length > config.maxBulkDevices) throw badRequest(`At most ${config.maxBulkDevices} devices per import`);

  const { role, location_id: myLoc } = req.user;
  const isAdmin = role === 'admin';
  const defaultPlaceId = !isAdmin && myLoc
    ? (await db.get('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1', myLoc))?.id || null
    : null;
  const placeByName = (lid, name) => db.get('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = LOWER(?) LIMIT 1', lid, name);

  const prepared = [];
  for (const [index, raw] of rows.entries()) {
    const rowLabel = `Row ${index + 1}`;
    if (!raw || typeof raw !== 'object') throw badRequest(`${rowLabel}: invalid row`);
    let f;
    try {
      f = readDeviceFields(raw);
    } catch (e) {
      throw badRequest(`${rowLabel}: ${e.message}`);
    }
    if (!f.type) continue; // rows without a type are skipped, as before

    let placeId = toId(raw.place_id);
    if (raw.place_id !== undefined && raw.place_id !== null && raw.place_id !== '' && !placeId) {
      throw badRequest(`${rowLabel}: invalid place_id`);
    }
    if (placeId) {
      const place = await db.get('SELECT location_id FROM places WHERE id = ?', placeId);
      if (!place) throw badRequest(`${rowLabel}: place not found`);
      if (!canAccessLocation(req.user, place.location_id)) throw forbidden(`${rowLabel}: access denied to this place`);
    } else if (!isAdmin) {
      placeId = (f.location && myLoc && (await placeByName(myLoc, f.location))?.id) || defaultPlaceId;
      if (!placeId) throw badRequest('No place available in your location. Create a place first.');
    }
    prepared.push({ ...f, status: DEVICE_STATUSES.includes(f.status) ? f.status : 'active', placeId });
  }

  const created = await db.tx(async () => {
    const out = [];
    for (const d of prepared) {
      // eslint-disable-next-line no-await-in-loop
      const id = await db.insert(`
        INSERT INTO devices (type, model, serial_number, "user", status, location, purchase_date, notes, place_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, d.type, d.model ?? null, d.serial_number ?? null, d.user ?? null,
      d.status, d.location ?? null, d.purchase_date ?? null, d.notes ?? null, d.placeId);
      // eslint-disable-next-line no-await-in-loop
      out.push(await getRawDevice(id));
    }
    return out;
  });

  await logActivity(req.user.id, 'import', 'device', null, isAdmin ? null : myLoc, { count: created.length });
  res.status(201).json({ created: created.length, devices: created });
});

module.exports = router;
