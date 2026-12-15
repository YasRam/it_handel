const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { canAccessLocation } = require('../lib/access');
const { can } = require('../lib/permissions');
const { logActivity } = require('../lib/activity');
const { selectMap, mapPermission, atLeast } = require('../lib/mapAccess');
const { requireAuth, requireWriter } = require('../middleware/auth');

// Detachable parts (RAM, disks, mouse, keyboard...) kept in a per-location inventory
// and installed on "main" devices.
const router = express.Router();
router.use(requireAuth);

const KINDS = ['internal', 'external'];

/** Best permission the user has on any map of the location, combined with the location rule. */
async function locationPermission(user, locationId) {
  if (user.role === 'admin') return 'edit';
  let best = 'none';
  if (user.access) best = can(user, 'maps.edit', locationId) ? 'edit' : (can(user, 'maps.view', locationId) ? 'view' : 'none');
  else if (canAccessLocation(user, locationId)) best = user.role === 'viewer' ? 'view' : 'edit';
  const maps = await db.all('SELECT m.id FROM floor_maps m JOIN places p ON m.place_id = p.id WHERE p.location_id = ?', locationId);
  for (const { id } of maps) {
    // eslint-disable-next-line no-await-in-loop
    const perm = await mapPermission(user, await selectMap.get(id));
    if (atLeast(perm, best) && perm !== best) best = perm;
  }
  return best;
}

async function requireLocation(user, locationId, needed) {
  const perm = await locationPermission(user, locationId);
  if (perm === 'none') throw notFound('Location not found');
  if (!atLeast(perm, needed)) throw forbidden();
}

const getComponent = async (id) => await db.get('SELECT * FROM components WHERE id = ?', id);

async function mainDeviceIn(deviceId, locationId) {
  const d = await db.get(`
    SELECT d.id, d.type, d.label, p.location_id, COALESCE(t.category, 'other') AS category
    FROM devices d JOIN places p ON d.place_id = p.id LEFT JOIN device_types t ON t.name = d.type WHERE d.id = ?
  `, deviceId);
  if (!d || d.location_id !== locationId) throw badRequest('Device must be in the same location');
  if (d.category !== 'main') throw badRequest('Components can only be installed on main devices (PC, laptop, server)');
  return d;
}

function readFields(body, partial) {
  const out = {};
  if (!partial || body.name !== undefined) {
    out.name = cleanText(body.name, 'Name', 100);
    if (!out.name) throw badRequest('Name is required');
  }
  if (body.kind !== undefined) {
    if (!KINDS.includes(body.kind)) throw badRequest('kind must be internal or external');
    out.kind = body.kind;
  } else if (!partial) out.kind = 'internal';
  if (!partial || body.spec !== undefined) out.spec = cleanText(body.spec, 'Spec', 200);
  if (!partial || body.serial_number !== undefined) out.serial_number = cleanText(body.serial_number, 'Serial number', 200);
  return out;
}

router.get('/', async (req, res) => {
  const lid = toId(req.query.location_id) || req.user.location_id;
  if (!lid) throw badRequest('location_id is required');
  await requireLocation(req.user, lid, 'view');
  res.json(await db.all('SELECT * FROM components WHERE location_id = ? ORDER BY name, id', lid));
});

router.post('/', requireWriter, async (req, res) => {
  const lid = toId(req.body?.location_id);
  if (!lid || !await db.get('SELECT id FROM locations WHERE id = ?', lid)) throw badRequest('Valid location_id is required');
  await requireLocation(req.user, lid, 'edit');
  const f = readFields(req.body || {}, false);
  const deviceId = optionalId(req.body?.device_id, 'device_id');
  if (deviceId) await mainDeviceIn(deviceId, lid);
  const lastInsertRowid = await db.insert(`
    INSERT INTO components (location_id, name, kind, spec, serial_number, device_id) VALUES (?, ?, ?, ?, ?, ?)
  `, lid, f.name, f.kind, f.spec, f.serial_number, deviceId);
  await logActivity(req.user.id, 'create', 'component', lastInsertRowid, lid, { name: f.name, device_id: deviceId });
  res.status(201).json(await getComponent(lastInsertRowid));
});

router.patch('/:id', requireWriter, async (req, res) => {
  const id = toId(req.params.id);
  const c = id && await getComponent(id);
  if (!c) throw notFound('Component not found');
  await requireLocation(req.user, c.location_id, 'edit');
  const f = readFields(req.body || {}, true);
  if (req.body?.device_id !== undefined) {
    const deviceId = optionalId(req.body.device_id, 'device_id');
    if (deviceId) await mainDeviceIn(deviceId, c.location_id);
    f.device_id = deviceId;
  }
  const keys = Object.keys(f);
  if (keys.length) {
    await db.run(`UPDATE components SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => f[k]), id);
  }
  const action = f.device_id === undefined ? 'update' : (f.device_id ? 'install' : 'uninstall');
  await logActivity(req.user.id, action, 'component', id, c.location_id, { name: c.name, device_id: f.device_id ?? c.device_id });
  res.json(await getComponent(id));
});

router.delete('/:id', requireWriter, async (req, res) => {
  const id = toId(req.params.id);
  const c = id && await getComponent(id);
  if (!c) throw notFound('Component not found');
  await requireLocation(req.user, c.location_id, 'edit');
  await db.run('DELETE FROM components WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'component', id, c.location_id, { name: c.name });
  res.status(204).send();
});

module.exports = router;
