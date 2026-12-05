const path = require('path');
const crypto = require('crypto');
const { imageSize } = require('image-size');
const config = require('../config');
const db = require('../db');
const storage = require('./storage');
const { badRequest } = require('./http');

// Short keys used by the extraction tool -> device type names in the app.
const TYPE_NAMES = {
  pc: 'pc', laptop: 'laptop', server: 'server', printer: 'printer', mfp: 'printer & scanner', scanner: 'scanner',
  bcprinter: 'barcode printer', bcscanner: 'barcode scanner', finger: 'finger print', screen: 'monitor',
  touch: 'touch screen', projector: 'projector', cam: 'camera', ipcam: 'ip camera', speaker: 'speaker', mic: 'mic',
  volume: 'volume', router: 'router', switch: 'switch', ap: 'access point', inet: 'internet point',
  flash: 'flash internet', rack: 'rack', ups: 'ups', dvr: 'dvr/nvr', amp: 'amplifier',
};
const LIMITS = { maps: 200, devices: 20000 };
const IMAGE_EXT = { png: '.png', jpg: '.jpg', webp: '.webp' };
const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function sniffImage(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const text = (v, label, max) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw badRequest(`${label} is too long`);
  return s;
};

/** Checks data.json before anything is written, so a bad package changes nothing. */
async function validate(data) {
  if (!data || !Array.isArray(data.maps) || !Array.isArray(data.devices)) throw badRequest('data.json must have "maps" and "devices" arrays');
  if (data.maps.length === 0) throw badRequest('The package has no maps');
  if (data.maps.length > LIMITS.maps) throw badRequest(`At most ${LIMITS.maps} maps per package`);
  if (data.devices.length > LIMITS.devices) throw badRequest(`At most ${LIMITS.devices} devices per package`);
  const knownTypes = new Set((await db.all('SELECT name FROM device_types')).map((t) => t.name));
  const ids = new Set();
  const maps = data.maps.map((m, i) => {
    const id = text(m?.id, `Map ${i + 1} id`, 50);
    if (!id || ids.has(id)) throw badRequest(`Map ${i + 1} needs a unique id`);
    ids.add(id);
    const name = text(m.name, `Map ${i + 1} name`, 100);
    if (!name) throw badRequest(`Map ${i + 1} needs a name`);
    const img = text(m.img, `Map ${i + 1} image`, 200);
    if (!img || img.includes('..') || path.isAbsolute(img)) throw badRequest(`Map ${i + 1} has an invalid image path`);
    return {
      id, name, img,
      building: text(m.building, 'Building', 100) || 'Imported',
      floor: text(m.floor, 'Floor', 50) || null,
      source: text(m.source, 'Source', 100) || null,
    };
  });
  const devices = data.devices.map((d, i) => {
    if (!ids.has(String(d?.mapId))) throw badRequest(`Device ${i + 1} refers to an unknown map`);
    const x = Number(d.x);
    const y = Number(d.y);
    if (![x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) throw badRequest(`Device ${i + 1} position must be between 0 and 1`);
    const raw = text(d.type, `Device ${i + 1} type`, 50).toLowerCase();
    const type = TYPE_NAMES[raw] || raw;
    if (!knownTypes.has(type)) throw badRequest(`Device ${i + 1} has an unknown type "${raw}"`);
    return { mapId: String(d.mapId), type, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  });
  return { maps, devices };
}

/**
 * Imports a maps package: each building becomes a location, each map a place with its floor map.
 * `readImage(relativePath)` returns the image bytes (from a folder or a zip).
 * Places that already have a map are skipped, so the same package can be imported twice safely.
 */
async function importMaps(rawData, readImage, { userId = null } = {}) {
  const { maps, devices } = await validate(rawData);

  // Read and check every image first (nothing is written if one is missing or not an image).
  const images = new Map();
  maps.forEach((m) => {
    const buf = readImage(m.img);
    if (!buf) throw badRequest(`Image not found in package: ${m.img}`);
    const kind = sniffImage(buf);
    if (!kind) throw badRequest(`Not a PNG, JPEG or WebP image: ${m.img}`);
    if (buf.length > config.maxMapImageBytes) throw badRequest(`Image too large: ${m.img}`);
    const { width, height } = imageSize(buf);
    images.set(m.id, { buf, kind, width, height });
  });

  const result = { maps: 0, devices: 0, locations: [], skipped: [] };
  const written = [];
  try {
    await db.tx(async () => {
      for (const m of maps) {
        /* eslint-disable no-await-in-loop */
        const locId = (await db.get('SELECT id FROM locations WHERE name = ?', m.building))?.id
          ?? await db.insert('INSERT INTO locations (name) VALUES (?)', m.building);
        if (!result.locations.includes(m.building)) result.locations.push(m.building);
        const placeId = (await db.get('SELECT id FROM places WHERE location_id = ? AND name = ?', locId, m.name))?.id
          ?? await db.insert('INSERT INTO places (location_id, name) VALUES (?, ?)', locId, m.name);
        if (await db.get('SELECT id FROM floor_maps WHERE place_id = ?', placeId)) {
          result.skipped.push(`${m.building} / ${m.name}`);
          continue;
        }
        const img = images.get(m.id);
        const file = `${crypto.randomUUID()}${IMAGE_EXT[img.kind]}`;
        await storage.put(file, img.buf, IMAGE_MIME[img.kind]);
        written.push(file);
        await db.run(`INSERT INTO floor_maps (place_id, name, floor, image_file, image_width, image_height, created_by)
                      VALUES (?, ?, ?, ?, ?, ?, ?)`, placeId, m.name, m.floor, file, img.width, img.height, userId);
        result.maps += 1;
        for (const d of devices.filter((x) => x.mapId === m.id)) {
          await db.run(`INSERT INTO devices (type, status, place_id, map_x, map_y, notes) VALUES (?, 'active', ?, ?, ?, ?)`,
            d.type, placeId, d.x, d.y, m.source ? `Imported from ${m.source}` : null);
          result.devices += 1;
        }
        /* eslint-enable no-await-in-loop */
      }
    });
  } catch (err) {
    // The database rolled back: remove the image files stored so far.
    await Promise.all(written.map((f) => storage.remove(f).catch(() => {})));
    throw err;
  }
  return result;
}

module.exports = { importMaps, TYPE_NAMES };
