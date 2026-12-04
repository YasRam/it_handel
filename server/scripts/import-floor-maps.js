#!/usr/bin/env node
/**
 * Imports floor maps and their device positions from a private folder.
 *
 * Building layouts are sensitive, so this data is NOT kept in the repository.
 * Put the folder at server/seed-private/floor-maps (git-ignored) or pass its path:
 *
 *   node scripts/import-floor-maps.js [folder]
 *
 * The folder holds data.json and the map images it references:
 *   { "maps":    [{ "id": "m1", "name": "...", "building": "...", "floor": "...", "img": "maps/m01.png" }],
 *     "devices": [{ "mapId": "m1", "type": "pc", "x": 0.42, "y": 0.18 }] }
 *
 * Each building becomes a location, each map a place with its floor map. Places that already
 * have a map are skipped, so the script can be re-run safely.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { imageSize } = require('image-size');
const config = require('../config');
const db = require('../db');

// Short keys used by the extraction tool -> device type names in the app.
const TYPE_NAMES = {
  pc: 'pc', laptop: 'laptop', server: 'server', printer: 'printer', mfp: 'printer & scanner', scanner: 'scanner',
  bcprinter: 'barcode printer', bcscanner: 'barcode scanner', finger: 'finger print', screen: 'monitor',
  touch: 'touch screen', projector: 'projector', cam: 'camera', ipcam: 'ip camera', speaker: 'speaker', mic: 'mic',
  volume: 'volume', router: 'router', switch: 'switch', ap: 'access point', inet: 'internet point',
  flash: 'flash internet', rack: 'rack', ups: 'ups', dvr: 'dvr/nvr', amp: 'amplifier',
};

function main() {
  const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'seed-private', 'floor-maps'));
  const dataFile = path.join(dir, 'data.json');
  if (!fs.existsSync(dataFile)) {
    console.error(`No data.json in ${dir}`);
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const findLocation = db.prepare('SELECT id FROM locations WHERE name = ?');
  const addLocation = db.prepare('INSERT INTO locations (name) VALUES (?)');
  const findPlace = db.prepare('SELECT id FROM places WHERE location_id = ? AND name = ?');
  const addPlace = db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)');
  const hasMap = db.prepare('SELECT id FROM floor_maps WHERE place_id = ?');
  const addMap = db.prepare(`INSERT INTO floor_maps (place_id, name, floor, image_file, image_width, image_height)
                             VALUES (?, ?, ?, ?, ?, ?)`);
  const addDevice = db.prepare(`INSERT INTO devices (type, status, place_id, map_x, map_y, notes)
                                VALUES (?, 'active', ?, ?, ?, ?)`);

  let maps = 0;
  let devices = 0;
  db.transaction(() => {
    for (const m of data.maps) {
      const building = String(m.building || 'Imported').trim();
      const locId = findLocation.get(building)?.id ?? addLocation.run(building).lastInsertRowid;
      const placeId = findPlace.get(locId, m.name)?.id ?? addPlace.run(locId, m.name).lastInsertRowid;
      if (hasMap.get(placeId)) {
        console.log(`skip  ${building} / ${m.name} (already has a map)`);
        continue;
      }
      const src = path.join(dir, m.img);
      const buf = fs.readFileSync(src);
      const { width, height } = imageSize(buf);
      const file = `${crypto.randomUUID()}${path.extname(src).toLowerCase()}`;
      fs.writeFileSync(path.join(config.uploadsDir, file), buf);
      addMap.run(placeId, m.name, m.floor || null, file, width, height);
      maps += 1;
      for (const d of data.devices.filter((x) => x.mapId === m.id)) {
        const type = TYPE_NAMES[d.type] || d.type;
        addDevice.run(type, placeId, d.x, d.y, m.source ? `Imported from ${m.source}` : null);
        devices += 1;
      }
      console.log(`added ${building} / ${m.name}`);
    }
  })();
  console.log(`Done: ${maps} maps, ${devices} devices.`);
}

main();
