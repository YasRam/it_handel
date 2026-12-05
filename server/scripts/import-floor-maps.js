#!/usr/bin/env node
/**
 * Imports floor maps and their device positions from a private folder or .zip package.
 * (Admins can also do this from the app: Floor Maps -> Import maps.)
 *
 * Building layouts are sensitive, so this data is NOT kept in the repository.
 * Put the folder at server/seed-private/floor-maps (git-ignored) or pass a folder or .zip path:
 *
 *   node scripts/import-floor-maps.js [folder-or-zip]
 *
 * It writes to the same database as the server: DATABASE_URL (e.g. Supabase) when set, else the local one.
 *
 * The package holds data.json and the map images it references:
 *   { "maps":    [{ "id": "m1", "name": "...", "building": "...", "floor": "...", "img": "maps/m01.png" }],
 *     "devices": [{ "mapId": "m1", "type": "pc", "x": 0.42, "y": 0.18 }] }
 */
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { importMaps } = require('../lib/importMaps');
const { openPackage } = require('../lib/mapsPackage');

const target = path.resolve(process.argv[2] || path.join(__dirname, '..', 'seed-private', 'floor-maps'));
if (!fs.existsSync(target)) {
  console.error(`Not found: ${target}`);
  process.exit(1);
}
(async () => {
  const pkg = fs.statSync(target).isDirectory()
    ? { data: JSON.parse(fs.readFileSync(path.join(target, 'data.json'), 'utf8')), read: (p) => {
      const file = path.resolve(target, p);
      return file.startsWith(target + path.sep) && fs.existsSync(file) ? fs.readFileSync(file) : null;
    } }
    : openPackage(fs.readFileSync(target));
  const r = await importMaps(pkg.data, pkg.read);
  r.skipped.forEach((s) => console.log(`skip  ${s} (already has a map)`));
  console.log(`Done: ${r.maps} maps, ${r.devices} devices (${r.locations.join(', ')}).`);
  await db.close();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
