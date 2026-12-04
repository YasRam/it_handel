const fs = require('fs');
const path = require('path');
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

function saveImage(file) {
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
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(config.uploadsDir, name), file.buffer, { flag: 'wx' });
  return { name, width: size.width, height: size.height };
}

const imagePath = (fileName) => path.join(config.uploadsDir, path.basename(fileName));
const removeImage = (fileName) => fs.rm(imagePath(fileName), { force: true }, () => {});

// Turns multer errors (file too large, unexpected field) into 400s instead of 500s.
const acceptImage = (req, res, next) => upload.single('image')(req, res, (err) => {
  if (!err) return next();
  if (err instanceof multer.MulterError) {
    return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Map image is too large' : 'Invalid upload'));
  }
  next(err);
});

// ---------- loaders ----------
function loadMap(req, needed) {
  const id = toId(req.params.id);
  const map = id && selectMap.get(id);
  if (!map) throw notFound('Map not found');
  const permission = mapPermission(req.user, map);
  // Hide maps the user may not see at all, so ids cannot be probed.
  if (permission === 'none') throw notFound('Map not found');
  if (!atLeast(permission, needed)) throw forbidden('You can only view this map');
  return { map, permission };
}

const deviceSelect = `
  SELECT d.id, d.type, d.label, d.model, d.serial_number, d.user, d.status, d.notes, d.place_id,
         d.map_x, d.map_y, d.net_type, d.net_via_id, COALESCE(t.category, 'other') AS category, t.icon
  FROM devices d LEFT JOIN device_types t ON t.name = d.type
`;
const getDevice = (id) => db.prepare(`${deviceSelect} WHERE d.id = ?`).get(id);
const locationOfPlace = (placeId) => db.prepare('SELECT location_id FROM places WHERE id = ?').get(placeId)?.location_id ?? null;

function deviceDetails(ids) {
  if (!ids.length) return { specs: {}, parents: {} };
  const marks = ids.map(() => '?').join(',');
  const specs = {};
  db.prepare(`SELECT device_id, key, value FROM device_specs WHERE device_id IN (${marks}) ORDER BY device_id, position, id`)
    .all(...ids).forEach((s) => { (specs[s.device_id] ||= []).push({ key: s.key, value: s.value }); });
  const parents = {};
  db.prepare(`SELECT child_id, parent_id FROM device_links WHERE child_id IN (${marks})`)
    .all(...ids).forEach((l) => { (parents[l.child_id] ||= []).push(l.parent_id); });
  return { specs, parents };
}

function fullDevice(id) {
  const d = getDevice(id);
  if (!d) return null;
  const { specs, parents } = deviceDetails([id]);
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

// ---------- maps ----------
router.get('/', (req, res) => {
  const rows = db.prepare(`
    SELECT m.*, p.name AS place_name, p.location_id, l.name AS location_name,
           (SELECT COUNT(*) FROM devices d WHERE d.place_id = m.place_id) AS device_count,
           (SELECT COUNT(*) FROM devices d WHERE d.place_id = m.place_id AND d.map_x IS NOT NULL) AS placed_count
    FROM floor_maps m JOIN places p ON m.place_id = p.id JOIN locations l ON p.location_id = l.id
    ORDER BY l.name, m.name
  `).all();
  res.json(rows
    .map((m) => ({ ...publicMap(m, mapPermission(req.user, m)), device_count: m.device_count, placed_count: m.placed_count }))
    .filter((m) => m.permission !== 'none'));
});

router.post('/', requireWriter, acceptImage, (req, res) => {
  const placeId = toId(req.body?.place_id);
  if (!placeId) throw badRequest('place_id is required');
  const place = db.prepare('SELECT * FROM places WHERE id = ?').get(placeId);
  if (!place) throw badRequest('Invalid place');
  if (!canAccessLocation(req.user, place.location_id)) throw forbidden('Access denied to this place');
  if (db.prepare('SELECT id FROM floor_maps WHERE place_id = ?').get(placeId)) throw badRequest('This place already has a map');
  const name = cleanText(req.body?.name, 'Name', 100) || place.name;
  const floor = cleanText(req.body?.floor, 'Floor', 50);

  const img = saveImage(req.file);
  let id;
  try {
    id = db.prepare(`
      INSERT INTO floor_maps (place_id, name, floor, image_file, image_width, image_height, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(placeId, name, floor, img.name, img.width, img.height, req.user.id).lastInsertRowid;
  } catch (err) {
    removeImage(img.name);
    throw err;
  }
  logActivity(req.user.id, 'create', 'floor_map', id, place.location_id, { name });
  const map = selectMap.get(id);
  res.status(201).json(publicMap(map, mapPermission(req.user, map)));
});

// Admin: import a whole maps package (.zip with data.json + drawings), e.g. prepared from PDF plans.
const packageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 5 } });
router.post('/import', requireRole('admin'), (req, res, next) => packageUpload.single('package')(req, res, (err) => {
  if (err instanceof multer.MulterError) return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Package is too large' : 'Invalid upload'));
  if (err) return next(err);
  if (!req.file) return next(badRequest('A .zip package is required'));
  try {
    const pkg = openPackage(req.file.buffer);
    const result = importMaps(pkg.data, pkg.read, { userId: req.user.id });
    logActivity(req.user.id, 'import', 'floor_map', null, null, { maps: result.maps, devices: result.devices });
    res.status(201).json(result);
  } catch (e) {
    next(e);
  }
}));

router.get('/:id', (req, res) => {
  const { map, permission } = loadMap(req, 'view');
  const devices = db.prepare(`${deviceSelect} WHERE d.place_id = ? ORDER BY d.type, d.id`).all(map.place_id);
  const { specs, parents } = deviceDetails(devices.map((d) => d.id));
  const locationDevices = db.prepare(`
    SELECT d.id, d.type, d.label, d.model, d.place_id, p.name AS place_name, COALESCE(t.category, 'other') AS category
    FROM devices d JOIN places p ON d.place_id = p.id LEFT JOIN device_types t ON t.name = d.type
    WHERE p.location_id = ? ORDER BY p.name, d.type, d.id
  `).all(map.location_id);
  const components = db.prepare(`
    SELECT id, name, kind, spec, serial_number, device_id FROM components WHERE location_id = ? ORDER BY name, id
  `).all(map.location_id);
  const otherMaps = db.prepare(`
    SELECT m.id, m.name FROM floor_maps m WHERE m.id != ? ORDER BY m.name
  `).all(map.id).filter((m) => atLeast(mapPermission(req.user, selectMap.get(m.id)), 'edit'));

  res.json({
    map: publicMap(map, permission),
    devices: devices.map((d) => ({ ...d, specs: specs[d.id] || [], parents: parents[d.id] || [] })),
    locationDevices,
    components,
    otherMaps,
  });
});

router.get('/:id/image', (req, res) => {
  const { map } = loadMap(req, 'view');
  const file = imagePath(map.image_file);
  if (!fs.existsSync(file)) throw notFound('Map image not found');
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(file);
});

router.patch('/:id', (req, res) => {
  const { map } = loadMap(req, 'edit');
  const name = req.body?.name !== undefined ? cleanText(req.body.name, 'Name', 100) : map.name;
  if (!name) throw badRequest('Name is required');
  const floor = req.body?.floor !== undefined ? cleanText(req.body.floor, 'Floor', 50) : map.floor;
  db.prepare('UPDATE floor_maps SET name = ?, floor = ? WHERE id = ?').run(name, floor, map.id);
  logActivity(req.user.id, 'update', 'floor_map', map.id, map.location_id, { name, floor });
  const updated = selectMap.get(map.id);
  res.json(publicMap(updated, mapPermission(req.user, updated)));
});

const deleteMap = db.transaction((map) => {
  db.prepare('DELETE FROM floor_map_access WHERE map_id = ?').run(map.id);
  db.prepare('DELETE FROM floor_maps WHERE id = ?').run(map.id);
  db.prepare('UPDATE devices SET map_x = NULL, map_y = NULL WHERE place_id = ?').run(map.place_id);
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const { map } = loadMap(req, 'edit');
  deleteMap(map);
  removeImage(map.image_file);
  logActivity(req.user.id, 'delete', 'floor_map', map.id, map.location_id, { name: map.name });
  res.status(204).send();
});

// ---------- access (admin) ----------
router.get('/:id/access', requireRole('admin'), (req, res) => {
  const { map } = loadMap(req, 'view');
  const users = db.prepare(`
    SELECT u.id, u.username, u.role, u.location_id, a.permission AS granted
    FROM users u LEFT JOIN floor_map_access a ON a.user_id = u.id AND a.map_id = ?
    ORDER BY u.username
  `).all(map.id);
  res.json(users.map((u) => ({ ...u, effective: mapPermission(u, map) })));
});

router.put('/:id/access', requireRole('admin'), (req, res) => {
  const { map } = loadMap(req, 'view');
  const grants = req.body?.grants;
  if (!Array.isArray(grants) || grants.length > 1000) throw badRequest('grants array is required');
  const clean = grants.map((g) => {
    const userId = toId(g?.user_id);
    if (!userId || !db.prepare('SELECT id FROM users WHERE id = ?').get(userId)) throw badRequest('Invalid user');
    if (g.permission !== null && !PERMISSIONS.includes(g.permission)) throw badRequest('Invalid permission');
    return { userId, permission: g.permission };
  });
  db.transaction(() => {
    clean.forEach(({ userId, permission }) => {
      if (permission === null) {
        db.prepare('DELETE FROM floor_map_access WHERE map_id = ? AND user_id = ?').run(map.id, userId);
      } else {
        db.prepare(`
          INSERT INTO floor_map_access (map_id, user_id, permission) VALUES (?, ?, ?)
          ON CONFLICT(map_id, user_id) DO UPDATE SET permission = excluded.permission
        `).run(map.id, userId, permission);
      }
    });
  })();
  logActivity(req.user.id, 'update', 'floor_map_access', map.id, map.location_id, { changes: clean.length });
  res.status(204).send();
});

// ---------- device positions (bulk move, also used to move devices between maps) ----------
router.patch('/:id/positions', (req, res) => {
  const { map } = loadMap(req, 'edit');
  const list = req.body?.positions;
  if (!Array.isArray(list) || list.length === 0) throw badRequest('positions array is required');
  if (list.length > MAX_POSITIONS) throw badRequest(`At most ${MAX_POSITIONS} positions per request`);

  const moves = list.map((p, i) => {
    const id = toId(p?.device_id);
    const device = id && db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!device) throw badRequest(`Position ${i + 1}: device not found`);
    const x = readPosition(p.x, 'x');
    const y = readPosition(p.y, 'y');
    if ((x === null) !== (y === null)) throw badRequest(`Position ${i + 1}: x and y must both be set or both be null`);
    if (device.place_id !== map.place_id) {
      // Moving a device onto this map from another place: the user must also control its current place.
      const fromMap = db.prepare('SELECT id FROM floor_maps WHERE place_id = ?').get(device.place_id);
      const fromPerm = fromMap ? mapPermission(req.user, selectMap.get(fromMap.id)) : 'none';
      if (!atLeast(fromPerm, 'edit') && !(req.user.role !== 'viewer' && canAccessDevice(req.user, device))) {
        throw forbidden(`Position ${i + 1}: you cannot move this device`);
      }
    }
    return { device, x, y };
  });

  db.transaction(() => {
    moves.forEach(({ device, x, y }) => {
      if (device.place_id !== map.place_id) {
        const changesLocation = locationOfPlace(device.place_id) !== map.location_id;
        db.prepare('UPDATE devices SET place_id = ?, map_x = ?, map_y = ? WHERE id = ?').run(map.place_id, x, y, device.id);
        if (changesLocation) {
          // Links and internet sources only make sense inside one location.
          db.prepare('DELETE FROM device_links WHERE child_id = ? OR parent_id = ?').run(device.id, device.id);
          db.prepare('UPDATE devices SET net_via_id = NULL WHERE id = ? OR net_via_id = ?').run(device.id, device.id);
          db.prepare('UPDATE components SET device_id = NULL WHERE device_id = ?').run(device.id);
        }
      } else {
        db.prepare('UPDATE devices SET map_x = ?, map_y = ? WHERE id = ?').run(x, y, device.id);
      }
    });
  })();
  logActivity(req.user.id, 'move', 'device', moves.length === 1 ? moves[0].device.id : null, map.location_id, {
    map: map.name,
    count: moves.length,
  });
  res.json({ updated: moves.length });
});

// ---------- devices on a map ----------
function readTypeName(value) {
  const type = cleanText(value, 'Type', 50)?.toLowerCase();
  if (!type) throw badRequest('Type is required');
  if (!db.prepare('SELECT id FROM device_types WHERE name = ?').get(type)) throw badRequest('Unknown device type');
  return type;
}

router.post('/:id/devices', (req, res) => {
  const { map } = loadMap(req, 'edit');
  const b = req.body || {};
  const type = readTypeName(b.type);
  const x = b.x === undefined ? null : readPosition(b.x, 'x');
  const y = b.y === undefined ? null : readPosition(b.y, 'y');
  if ((x === null) !== (y === null)) throw badRequest('x and y must both be set or both be null');
  const status = DEVICE_STATUSES.includes(b.status) ? b.status : 'active';
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO devices (type, label, model, serial_number, user, status, notes, place_id, map_x, map_y)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(type, cleanText(b.label, 'Label', 100), cleanText(b.model, 'Model', 200), cleanText(b.serial_number, 'Serial number', 200),
    cleanText(b.user, 'User', 200), status, cleanText(b.notes, 'Notes', 2000), map.place_id, x, y);
  logActivity(req.user.id, 'create', 'device', lastInsertRowid, map.location_id, { type, map: map.name });
  res.status(201).json(fullDevice(lastInsertRowid));
});

function readSpecs(list) {
  if (!Array.isArray(list)) throw badRequest('specs must be an array');
  if (list.length > MAX_SPECS) throw badRequest(`At most ${MAX_SPECS} specs`);
  return list
    .map((s) => ({ key: cleanText(s?.key, 'Spec name', 100), value: cleanText(s?.value, 'Spec value', 500) }))
    .filter((s) => s.key && s.value);
}

function sameLocationDevice(id, locationId, label) {
  const d = getDevice(id);
  if (!d || locationOfPlace(d.place_id) !== locationId) throw badRequest(`${label} must be a device in the same location`);
  return d;
}

router.patch('/:id/devices/:deviceId', (req, res) => {
  const { map } = loadMap(req, 'edit');
  const deviceId = toId(req.params.deviceId);
  const existing = deviceId && getDevice(deviceId);
  if (!existing || existing.place_id !== map.place_id) throw notFound('Device not found on this map');
  const b = req.body || {};
  const sets = [];
  const vals = [];
  const text = (key, label, max) => {
    if (b[key] === undefined) return;
    sets.push(`${key} = ?`);
    vals.push(cleanText(b[key], label, max));
  };
  text('label', 'Label', 100);
  text('model', 'Model', 200);
  text('serial_number', 'Serial number', 200);
  text('user', 'User', 200);
  text('notes', 'Notes', 2000);
  if (b.type !== undefined) { sets.push('type = ?'); vals.push(readTypeName(b.type)); }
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
      const via = sameLocationDevice(viaId, map.location_id, 'Internet source');
      if (via.category !== 'network') throw badRequest('Internet source must be a network device');
    }
    sets.push('net_via_id = ?'); vals.push(viaId);
  }
  const specs = b.specs !== undefined ? readSpecs(b.specs) : null;
  let parents = null;
  if (b.parents !== undefined) {
    if (!Array.isArray(b.parents) || b.parents.length > 100) throw badRequest('parents must be an array');
    parents = [...new Set(b.parents.map((p) => optionalId(p, 'parent')).filter(Boolean))];
    const category = b.type !== undefined ? getDeviceTypeCategory(vals[sets.indexOf('type = ?')]) : existing.category;
    if (parents.length && category !== 'dependent') throw badRequest('Only dependent devices can be linked to other devices');
    parents.forEach((pid) => {
      if (pid === existing.id) throw badRequest('A device cannot depend on itself');
      const p = sameLocationDevice(pid, map.location_id, 'Linked device');
      if (!['main', 'network'].includes(p.category)) throw badRequest('Devices can only depend on main or network devices');
    });
  }

  db.transaction(() => {
    if (sets.length) db.prepare(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`).run(...vals, existing.id);
    if (specs) {
      db.prepare('DELETE FROM device_specs WHERE device_id = ?').run(existing.id);
      const ins = db.prepare('INSERT INTO device_specs (device_id, key, value, position) VALUES (?, ?, ?, ?)');
      specs.forEach((s, i) => ins.run(existing.id, s.key, s.value, i));
    }
    if (parents) {
      db.prepare('DELETE FROM device_links WHERE child_id = ?').run(existing.id);
      const ins = db.prepare('INSERT INTO device_links (child_id, parent_id) VALUES (?, ?)');
      parents.forEach((pid) => ins.run(existing.id, pid));
    }
    // A device that is no longer "main" cannot keep components installed.
    const now = getDevice(existing.id);
    if (now.category !== 'main') db.prepare('UPDATE components SET device_id = NULL WHERE device_id = ?').run(existing.id);
    if (now.category !== 'dependent') db.prepare('DELETE FROM device_links WHERE child_id = ?').run(existing.id);
  })();
  logActivity(req.user.id, 'update', 'device', existing.id, map.location_id, { map: map.name });
  res.json(fullDevice(existing.id));
});

function getDeviceTypeCategory(name) {
  return db.prepare('SELECT category FROM device_types WHERE name = ?').get(name)?.category || 'other';
}

module.exports = router;
