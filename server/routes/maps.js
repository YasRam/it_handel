const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { imageSize } = require('image-size');
const db = require('../db');
const config = require('../config');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { canAccessLocation, canAccessDevice } = require('../lib/access');
const { logActivity } = require('../lib/activity');
const { PERMISSIONS, selectMap, mapPermission, atLeast } = require('../lib/mapAccess');
const { requireAuth, requireRole, requireWriter } = require('../middleware/auth');
const { importMaps } = require('../lib/importMaps');
const { openPackage } = require('../lib/mapsPackage');
const storage = require('../lib/storage');

const router = express.Router();
router.use(requireAuth);

const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];
const NET_TYPES = ['cable', 'wifi', 'none'];
const MAX_POSITIONS = 2000;
const MAX_SPECS = 50;

// ---------- image upload ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxMapImageBytes, files: 1, fields: 10 },
});

/** Detects the real image type from its first bytes; the client-sent MIME type is not trusted. */
function sniffImage(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

async function saveImage(file) {
  if (!file) throw badRequest('Map image is required');
  const ext = sniffImage(file.buffer);
  if (!ext) throw badRequest('Map image must be a PNG, JPEG or WebP file');
  let size;
  try {
    size = imageSize(file.buffer);
  } catch {
    throw badRequest('Map image could not be read');
  }
  if (!size.width || !size.height || size.width > 20000 || size.height > 20000) throw badRequest('Map image has invalid dimensions');
  const name = `${crypto.randomUUID()}.${ext}`;
  await storage.put(name, file.buffer, IMAGE_TYPES[ext]);
  return { name, width: size.width, height: size.height };
}

const removeImage = (fileName) => storage.remove(fileName).catch((err) => console.error('Could not remove map image:', err.message));

// Turns multer errors (file too large, unexpected field) into 400s instead of 500s.
const acceptImage = (req, res, next) => upload.single('image')(req, res, (err) => {
  if (!err) return next();
  if (err instanceof multer.MulterError) {
    return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Map image is too large' : 'Invalid upload'));
  }
  next(err);
});

// ---------- loaders ----------
async function loadMap(req, needed) {
  const id = toId(req.params.id);
  const map = id && await selectMap.get(id);
  if (!map) throw notFound('Map not found');
  const permission = await mapPermission(req.user, map);
  // Hide maps the user may not see at all, so ids cannot be probed.
  if (permission === 'none') throw notFound('Map not found');
  if (!atLeast(permission, needed)) throw forbidden('You can only view this map');
  return { map, permission };
}

const deviceSelect = `
  SELECT d.id, d.type, d.label, d.model, d.serial_number, d.user, d.status, d.notes, d.place_id,
         d.map_x, d.map_y, d.net_type, d.net_via_id, COALESCE(t.category, 'other') AS category, t.icon,
         (SELECT COUNT(*) FROM tickets tk WHERE tk.device_id = d.id AND tk.status IN ('new', 'open', 'in_progress', 'pending')) AS open_tickets
  FROM devices d LEFT JOIN device_types t ON t.name = d.type
`;
const getDevice = async (id) => await db.get(`${deviceSelect} WHERE d.id = ?`, id);
const locationOfPlace = async (placeId) => (await db.get('SELECT location_id FROM places WHERE id = ?', placeId))?.location_id ?? null;

async function deviceDetails(ids) {
  if (!ids.length) return { specs: {}, parents: {} };
  const marks = ids.map(() => '?').join(',');
  const specs = {};
  (await db.all(`SELECT device_id, key, value FROM device_specs WHERE device_id IN (${marks}) ORDER BY device_id, position, id`, ...ids)).forEach((s) => { (specs[s.device_id] ||= []).push({ key: s.key, value: s.value }); });
  const parents = {};
  (await db.all(`SELECT child_id, parent_id FROM device_links WHERE child_id IN (${marks})`, ...ids)).forEach((l) => { (parents[l.child_id] ||= []).push(l.parent_id); });
  return { specs, parents };
}

async function fullDevice(id) {
  const d = await getDevice(id);
  if (!d) return null;
  const { specs, parents } = await deviceDetails([id]);
  return { ...d, specs: specs[id] || [], parents: parents[id] || [] };
}

function publicMap(map, permission) {
  return {
    id: map.id,
    name: map.name,
    floor: map.floor,
    place_id: map.place_id,
    place_name: map.place_name,
    location_id: map.location_id,
    location_name: map.location_name,
    image_width: map.image_width,
    image_height: map.image_height,
    image_url: `/api/maps/${map.id}/image`,
    permission,
  };
}

const readPosition = (v, field) => {
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw badRequest(`${field} must be between 0 and 1`);
  return Math.round(n * 10000) / 10000;
};

/** True if `deviceId` is already somewhere above `startId` in the chain of links (so linking would loop). */
async function isUpstreamOf(deviceId, startId) {
  const seen = new Set();
  let frontier = [startId];
  while (frontier.length && seen.size < 5000) {
    if (frontier.includes(deviceId)) return true;
    frontier.forEach((id) => seen.add(id));
    const marks = frontier.map(() => '?').join(',');
    // eslint-disable-next-line no-await-in-loop
    const rows = await db.all(`SELECT parent_id FROM device_links WHERE child_id IN (${marks})`, ...frontier);
    frontier = rows.map((r) => r.parent_id).filter((id) => !seen.has(id));
  }
  return false;
}

// ---------- shapes drawn on a map ----------
const SHAPE_KINDS = ['line', 'rect', 'label'];
const MAX_SHAPES_PER_MAP = 2000;
const frac = (v, name) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw badRequest(`${name} must be between 0 and 1`);
  return Math.round(n * 10000) / 10000;
};
const COLOR_RE = /^#[0-9a-f]{6}$/i;

/** Validates a shape from the client. Coordinates are fractions of the map's width/height. */
function readShape(b) {
  const kind = b?.kind;
  if (!SHAPE_KINDS.includes(kind)) throw badRequest('Unknown shape');
  const color = b.color === undefined || b.color === null ? null : String(b.color);
  if (color && !COLOR_RE.test(color)) throw badRequest('Invalid colour');
  const width = b.width === undefined ? 2 : Number(b.width);
  if (!Number.isFinite(width) || width < 0.5 || width > 20) throw badRequest('Invalid line width');
  let data;
  let label = null;
  if (kind === 'line') {
    if (!Array.isArray(b.points) || b.points.length < 2 || b.points.length > 200) throw badRequest('A line needs 2 to 200 points');
    data = { points: b.points.map((p) => [frac(p?.[0], 'x'), frac(p?.[1], 'y')]), color, width };
  } else if (kind === 'rect') {
    const x = frac(b.x, 'x');
    const y = frac(b.y, 'y');
    const w = frac(b.w, 'w');
    const h = frac(b.h, 'h');
    if (x + w > 1.0001 || y + h > 1.0001 || w <= 0 || h <= 0) throw badRequest('Rectangle is outside the map');
    data = { x, y, w, h, color, width };
  } else {
    label = cleanText(b.text, 'Text', 80);
    if (!label) throw badRequest('Text is required');
    const size = b.size === undefined ? 1 : Number(b.size);
    if (!Number.isFinite(size) || size < 0.4 || size > 5) throw badRequest('Invalid text size');
    data = { x: frac(b.x, 'x'), y: frac(b.y, 'y'), size, color };
  }
  return { kind, data, label };
}

const publicShape = (r) => ({ id: r.id, kind: r.kind, label: r.label, ...JSON.parse(r.data) });

async function loadShape(req, map) {
  const sid = toId(req.params.shapeId);
  const row = sid && await db.get('SELECT * FROM map_shapes WHERE id = ? AND map_id = ?', sid, map.id);
  if (!row) throw notFound('Shape not found');
  return row;
}

// ---------- maps ----------
router.get('/', async (req, res) => {
  const rows = await db.all(`
    SELECT m.*, p.name AS place_name, p.location_id, l.name AS location_name,
           (SELECT COUNT(*) FROM devices d WHERE d.place_id = m.place_id) AS device_count,
           (SELECT COUNT(*) FROM devices d WHERE d.place_id = m.place_id AND d.map_x IS NOT NULL) AS placed_count
    FROM floor_maps m JOIN places p ON m.place_id = p.id JOIN locations l ON p.location_id = l.id
    ORDER BY l.name, m.name
  `);
  const list = await Promise.all(rows.map(async (m) => ({
    ...publicMap(m, await mapPermission(req.user, m)), device_count: m.device_count, placed_count: m.placed_count,
  })));
  res.json(list.filter((m) => m.permission !== 'none'));
});

router.post('/', requireWriter, acceptImage, async (req, res) => {
  const placeId = toId(req.body?.place_id);
  if (!placeId) throw badRequest('place_id is required');
  const place = await db.get('SELECT * FROM places WHERE id = ?', placeId);
  if (!place) throw badRequest('Invalid place');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden('Access denied to this place');
  if (await db.get('SELECT id FROM floor_maps WHERE place_id = ?', placeId)) throw badRequest('This place already has a map');
  const name = cleanText(req.body?.name, 'Name', 100) || place.name;
  const floor = cleanText(req.body?.floor, 'Floor', 50);

  const img = await saveImage(req.file);
  let id;
  try {
    id = await db.insert(`
      INSERT INTO floor_maps (place_id, name, floor, image_file, image_width, image_height, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, placeId, name, floor, img.name, img.width, img.height, req.user.id);
  } catch (err) {
    await removeImage(img.name);
    throw err;
  }
  await logActivity(req.user.id, 'create', 'floor_map', id, place.location_id, { name });
  const map = await selectMap.get(id);
  res.status(201).json(publicMap(map, await mapPermission(req.user, map)));
});

// Admin: import a whole maps package (.zip with data.json + drawings), e.g. prepared from PDF plans.
const packageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 5 } });
router.post('/import', requireRole('admin'), (req, res, next) => packageUpload.single('package')(req, res, async (err) => {
  if (err instanceof multer.MulterError) return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Package is too large' : 'Invalid upload'));
  if (err) return next(err);
  if (!req.file) return next(badRequest('A .zip package is required'));
  try {
    const pkg = openPackage(req.file.buffer);
    const result = await importMaps(pkg.data, pkg.read, { userId: req.user.id });
    await logActivity(req.user.id, 'import', 'floor_map', null, null, { maps: result.maps, devices: result.devices });
    res.status(201).json(result);
  } catch (e) {
    next(e);
  }
}));

/** Finds room names (text drawn on maps) and map names across every map the user can see. */
router.get('/find', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json([]);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db.all(`
    SELECT s.id AS shape_id, s.map_id, s.label, s.data, m.name AS map_name, l.name AS location_name
    FROM map_shapes s JOIN floor_maps m ON s.map_id = m.id JOIN places p ON m.place_id = p.id JOIN locations l ON p.location_id = l.id
    WHERE s.kind = 'label' AND LOWER(s.label) LIKE ?
    ORDER BY l.name, m.name, s.label
    LIMIT 50
  `, like);
  const allowed = new Map();
  const out = [];
  for (const r of rows) {
    if (!allowed.has(r.map_id)) {
      // eslint-disable-next-line no-await-in-loop
      allowed.set(r.map_id, (await mapPermission(req.user, await selectMap.get(r.map_id))) !== 'none');
    }
    if (allowed.get(r.map_id)) {
      const d = JSON.parse(r.data);
      out.push({ shape_id: r.shape_id, map_id: r.map_id, label: r.label, map_name: r.map_name, location_name: r.location_name, x: d.x, y: d.y });
    }
  }
  res.json(out);
});

router.get('/:id', async (req, res) => {
  const { map, permission } = await loadMap(req, 'view');
  const devices = await db.all(`${deviceSelect} WHERE d.place_id = ? ORDER BY d.type, d.id`, map.place_id);
  const { specs, parents } = await deviceDetails(devices.map((d) => d.id));
  const locationDevices = await db.all(`
    SELECT d.id, d.type, d.label, d.model, d.place_id, p.name AS place_name, COALESCE(t.category, 'other') AS category
    FROM devices d JOIN places p ON d.place_id = p.id LEFT JOIN device_types t ON t.name = d.type
    WHERE p.location_id = ? ORDER BY p.name, d.type, d.id
  `, map.location_id);
  const components = await db.all(`
    SELECT id, name, kind, spec, serial_number, device_id FROM components WHERE location_id = ? ORDER BY name, id
  `, map.location_id);
  const candidates = await db.all('SELECT m.id, m.name FROM floor_maps m WHERE m.id != ? ORDER BY m.name', map.id);
  const editable = await Promise.all(candidates.map(async (m) => atLeast(await mapPermission(req.user, await selectMap.get(m.id)), 'edit')));
  const otherMaps = candidates.filter((m, i) => editable[i]);

  res.json({
    map: publicMap(map, permission),
    devices: devices.map((d) => ({ ...d, specs: specs[d.id] || [], parents: parents[d.id] || [] })),
    locationDevices,
    components,
    otherMaps,
    shapes: (await db.all('SELECT * FROM map_shapes WHERE map_id = ? ORDER BY id', map.id)).map(publicShape),
  });
});

router.post('/:id/shapes', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const shape = readShape(req.body);
  const { c } = await db.get('SELECT COUNT(*) AS c FROM map_shapes WHERE map_id = ?', map.id);
  if (c >= MAX_SHAPES_PER_MAP) throw badRequest('This map has too many drawings');
  const id = await db.insert('INSERT INTO map_shapes (map_id, kind, data, label, created_by) VALUES (?, ?, ?, ?, ?)',
    map.id, shape.kind, JSON.stringify(shape.data), shape.label, req.user.id);
  await logActivity(req.user.id, 'create', 'map_shape', id, map.location_id, { map: map.name, kind: shape.kind, label: shape.label });
  res.status(201).json(publicShape(await db.get('SELECT * FROM map_shapes WHERE id = ?', id)));
});

router.patch('/:id/shapes/:shapeId', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const row = await loadShape(req, map);
  const shape = readShape({ ...publicShape(row), ...req.body, kind: row.kind });
  await db.run('UPDATE map_shapes SET data = ?, label = ?, updated_at = now() WHERE id = ?', JSON.stringify(shape.data), shape.label, row.id);
  await logActivity(req.user.id, 'update', 'map_shape', row.id, map.location_id, { map: map.name, kind: row.kind, label: shape.label });
  res.json(publicShape(await db.get('SELECT * FROM map_shapes WHERE id = ?', row.id)));
});

router.delete('/:id/shapes/:shapeId', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const row = await loadShape(req, map);
  await db.run('DELETE FROM map_shapes WHERE id = ?', row.id);
  await logActivity(req.user.id, 'delete', 'map_shape', row.id, map.location_id, { map: map.name, kind: row.kind, label: row.label });
  res.json({ ok: true });
});

router.get('/:id/image', async (req, res) => {
  const { map } = await loadMap(req, 'view');
  const buf = await storage.get(map.image_file);
  if (!buf) throw notFound('Map image not found');
  const ext = map.image_file.split('.').pop();
  res.set('Cache-Control', 'private, max-age=3600');
  res.type(IMAGE_TYPES[ext] || 'application/octet-stream').send(buf);
});

router.patch('/:id', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const name = req.body?.name !== undefined ? cleanText(req.body.name, 'Name', 100) : map.name;
  if (!name) throw badRequest('Name is required');
  const floor = req.body?.floor !== undefined ? cleanText(req.body.floor, 'Floor', 50) : map.floor;
  await db.run('UPDATE floor_maps SET name = ?, floor = ? WHERE id = ?', name, floor, map.id);
  await logActivity(req.user.id, 'update', 'floor_map', map.id, map.location_id, { name, floor });
  const updated = await selectMap.get(map.id);
  res.json(publicMap(updated, await mapPermission(req.user, updated)));
});

const deleteMap = (map) => db.tx(async () => {
  await db.run('DELETE FROM floor_maps WHERE id = ?', map.id);
  await db.run('UPDATE devices SET map_x = NULL, map_y = NULL WHERE place_id = ?', map.place_id);
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  await deleteMap(map);
  await removeImage(map.image_file);
  await logActivity(req.user.id, 'delete', 'floor_map', map.id, map.location_id, { name: map.name });
  res.status(204).send();
});

// ---------- access (admin) ----------
router.get('/:id/access', requireRole('admin'), async (req, res) => {
  const { map } = await loadMap(req, 'view');
  const users = await db.all(`
    SELECT u.id, u.username, u.role, u.location_id, a.permission AS granted
    FROM users u LEFT JOIN floor_map_access a ON a.user_id = u.id AND a.map_id = ?
    ORDER BY u.username
  `, map.id);
  res.json(await Promise.all(users.map(async (u) => ({ ...u, effective: await mapPermission(u, map) }))));
});

router.put('/:id/access', requireRole('admin'), async (req, res) => {
  const { map } = await loadMap(req, 'view');
  const grants = req.body?.grants;
  if (!Array.isArray(grants) || grants.length > 1000) throw badRequest('grants array is required');
  const clean = [];
  for (const g of grants) {
    const userId = toId(g?.user_id);
    // eslint-disable-next-line no-await-in-loop
    if (!userId || !await db.get('SELECT id FROM users WHERE id = ?', userId)) throw badRequest('Invalid user');
    if (g.permission !== null && !PERMISSIONS.includes(g.permission)) throw badRequest('Invalid permission');
    clean.push({ userId, permission: g.permission });
  }
  await db.tx(async () => {
    for (const { userId, permission } of clean) {
      if (permission === null) {
        await db.run('DELETE FROM floor_map_access WHERE map_id = ? AND user_id = ?', map.id, userId);
      } else {
        await db.run(`
          INSERT INTO floor_map_access (map_id, user_id, permission) VALUES (?, ?, ?)
          ON CONFLICT(map_id, user_id) DO UPDATE SET permission = excluded.permission
        `, map.id, userId, permission);
      }
    }
  });
  await logActivity(req.user.id, 'update', 'floor_map_access', map.id, map.location_id, { changes: clean.length });
  res.status(204).send();
});

// ---------- device positions (bulk move, also used to move devices between maps) ----------
router.patch('/:id/positions', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const list = req.body?.positions;
  if (!Array.isArray(list) || list.length === 0) throw badRequest('positions array is required');
  if (list.length > MAX_POSITIONS) throw badRequest(`At most ${MAX_POSITIONS} positions per request`);

  const moves = [];
  for (const [i, p] of list.entries()) {
    const id = toId(p?.device_id);
    const device = id && await db.get('SELECT * FROM devices WHERE id = ?', id);
    if (!device) throw badRequest(`Position ${i + 1}: device not found`);
    const x = readPosition(p.x, 'x');
    const y = readPosition(p.y, 'y');
    if ((x === null) !== (y === null)) throw badRequest(`Position ${i + 1}: x and y must both be set or both be null`);
    if (device.place_id !== map.place_id) {
      // Moving a device onto this map from another place: the user must also control its current place.
      const fromMap = await db.get('SELECT id FROM floor_maps WHERE place_id = ?', device.place_id);
      const fromPerm = fromMap ? await mapPermission(req.user, await selectMap.get(fromMap.id)) : 'none';
      if (!atLeast(fromPerm, 'edit') && !(req.user.role !== 'viewer' && await canAccessDevice(req.user, device))) {
        throw forbidden(`Position ${i + 1}: you cannot move this device`);
      }
    }
    moves.push({ device, x, y });
  }

  await db.tx(async () => {
    for (const { device, x, y } of moves) {
      if (device.place_id !== map.place_id) {
        const changesLocation = await locationOfPlace(device.place_id) !== map.location_id;
        await db.run('UPDATE devices SET place_id = ?, map_x = ?, map_y = ? WHERE id = ?', map.place_id, x, y, device.id);
        if (changesLocation) {
          // Links and internet sources only make sense inside one location.
          await db.run('DELETE FROM device_links WHERE child_id = ? OR parent_id = ?', device.id, device.id);
          await db.run('UPDATE devices SET net_via_id = NULL WHERE id = ? OR net_via_id = ?', device.id, device.id);
          await db.run('UPDATE components SET device_id = NULL WHERE device_id = ?', device.id);
        }
      } else {
        await db.run('UPDATE devices SET map_x = ?, map_y = ? WHERE id = ?', x, y, device.id);
      }
    }
  });
  await logActivity(req.user.id, 'move', 'device', moves.length === 1 ? moves[0].device.id : null, map.location_id, {
    map: map.name,
    count: moves.length,
  });
  res.json({ updated: moves.length });
});

// ---------- devices on a map ----------
async function readTypeName(value) {
  const type = cleanText(value, 'Type', 50)?.toLowerCase();
  if (!type) throw badRequest('Type is required');
  if (!await db.get('SELECT id FROM device_types WHERE name = ?', type)) throw badRequest('Unknown device type');
  return type;
}

router.post('/:id/devices', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const b = req.body || {};
  const type = await readTypeName(b.type);
  const x = b.x === undefined ? null : readPosition(b.x, 'x');
  const y = b.y === undefined ? null : readPosition(b.y, 'y');
  if ((x === null) !== (y === null)) throw badRequest('x and y must both be set or both be null');
  const status = DEVICE_STATUSES.includes(b.status) ? b.status : 'active';
  const lastInsertRowid = await db.insert(`
    INSERT INTO devices (type, label, model, serial_number, "user", status, notes, place_id, map_x, map_y)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, type, cleanText(b.label, 'Label', 100), cleanText(b.model, 'Model', 200), cleanText(b.serial_number, 'Serial number', 200),
    cleanText(b.user, 'User', 200), status, cleanText(b.notes, 'Notes', 2000), map.place_id, x, y);
  await logActivity(req.user.id, 'create', 'device', lastInsertRowid, map.location_id, { type, map: map.name });
  res.status(201).json(await fullDevice(lastInsertRowid));
});

function readSpecs(list) {
  if (!Array.isArray(list)) throw badRequest('specs must be an array');
  if (list.length > MAX_SPECS) throw badRequest(`At most ${MAX_SPECS} specs`);
  return list
    .map((s) => ({ key: cleanText(s?.key, 'Spec name', 100), value: cleanText(s?.value, 'Spec value', 500) }))
    .filter((s) => s.key && s.value);
}

async function sameLocationDevice(id, locationId, label) {
  const d = await getDevice(id);
  if (!d || await locationOfPlace(d.place_id) !== locationId) throw badRequest(`${label} must be a device in the same location`);
  return d;
}

router.patch('/:id/devices/:deviceId', async (req, res) => {
  const { map } = await loadMap(req, 'edit');
  const deviceId = toId(req.params.deviceId);
  const existing = deviceId && await getDevice(deviceId);
  if (!existing || existing.place_id !== map.place_id) throw notFound('Device not found on this map');
  const b = req.body || {};
  const sets = [];
  const vals = [];
  const text = (key, label, max) => {
    if (b[key] === undefined) return;
    sets.push(`"${key}" = ?`);
    vals.push(cleanText(b[key], label, max));
  };
  text('label', 'Label', 100);
  text('model', 'Model', 200);
  text('serial_number', 'Serial number', 200);
  text('user', 'User', 200);
  text('notes', 'Notes', 2000);
  if (b.type !== undefined) { sets.push('type = ?'); vals.push(await readTypeName(b.type)); }
  if (b.status !== undefined) {
    if (!DEVICE_STATUSES.includes(b.status)) throw badRequest('Invalid status');
    sets.push('status = ?'); vals.push(b.status);
  }
  if (b.net_type !== undefined) {
    if (b.net_type !== null && !NET_TYPES.includes(b.net_type)) throw badRequest('Invalid net_type');
    sets.push('net_type = ?'); vals.push(b.net_type);
  }
  if (b.net_via_id !== undefined) {
    const viaId = optionalId(b.net_via_id, 'net_via_id');
    if (viaId) {
      if (viaId === existing.id) throw badRequest('A device cannot be its own internet source');
      const via = await sameLocationDevice(viaId, map.location_id, 'Internet source');
      if (via.category !== 'network') throw badRequest('Internet source must be a network device');
    }
    sets.push('net_via_id = ?'); vals.push(viaId);
  }
  const specs = b.specs !== undefined ? readSpecs(b.specs) : null;
  let parents = null;
  if (b.parents !== undefined) {
    if (!Array.isArray(b.parents) || b.parents.length > 100) throw badRequest('parents must be an array');
    parents = [...new Set(b.parents.map((p) => optionalId(p, 'parent')).filter(Boolean))];
    const category = b.type !== undefined ? await getDeviceTypeCategory(vals[sets.indexOf('type = ?')]) : existing.category;
    if (parents.length && !['dependent', 'network'].includes(category)) {
      throw badRequest('Only dependent and network devices can be linked to other devices');
    }
    for (const pid of parents) {
      if (pid === existing.id) throw badRequest('A device cannot depend on itself');
      // eslint-disable-next-line no-await-in-loop
      const p = await sameLocationDevice(pid, map.location_id, 'Linked device');
      // A network device (e.g. an internet point) is fed by another network device (a switch), possibly on another floor.
      if (category === 'network' && p.category !== 'network') throw badRequest('A network device can only be connected to another network device');
      if (!['main', 'network'].includes(p.category)) throw badRequest('Devices can only depend on main or network devices');
      // eslint-disable-next-line no-await-in-loop
      if (await isUpstreamOf(existing.id, pid)) throw badRequest('This link would make a loop');
    }
  }

  await db.tx(async () => {
    if (sets.length) await db.run(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`, ...vals, existing.id);
    if (specs) {
      await db.run('DELETE FROM device_specs WHERE device_id = ?', existing.id);
      for (const [i, s] of specs.entries()) {
        // eslint-disable-next-line no-await-in-loop
        await db.run('INSERT INTO device_specs (device_id, key, value, position) VALUES (?, ?, ?, ?)', existing.id, s.key, s.value, i);
      }
    }
    if (parents) {
      await db.run('DELETE FROM device_links WHERE child_id = ?', existing.id);
      for (const pid of parents) {
        // eslint-disable-next-line no-await-in-loop
        await db.run('INSERT INTO device_links (child_id, parent_id) VALUES (?, ?)', existing.id, pid);
      }
    }
    // A device that is no longer "main" cannot keep components installed.
    const now = await getDevice(existing.id);
    if (now.category !== 'main') await db.run('UPDATE components SET device_id = NULL WHERE device_id = ?', existing.id);
    if (!['dependent', 'network'].includes(now.category)) await db.run('DELETE FROM device_links WHERE child_id = ?', existing.id);
  });
  await logActivity(req.user.id, 'update', 'device', existing.id, map.location_id, { map: map.name });
  res.json(await fullDevice(existing.id));
});

async function getDeviceTypeCategory(name) {
  return (await db.get('SELECT category FROM device_types WHERE name = ?', name))?.category || 'other';
}

module.exports = router;
