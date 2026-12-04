/**
 * Importing a maps package (.zip with data.json + drawings).
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const AdmZip = require('adm-zip');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const config = require('../config');
const { hashPassword } = require('../db');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAwMDAxMDAAAAfDgIBNAxT1gAAAABJRU5ErkJggg==',
  'base64'
);

function makePackage({ data, files = {}, top = 'floor-maps/' } = {}) {
  const zip = new AdmZip();
  const d = data || {
    maps: [
      { id: 'm1', name: 'Basement', building: 'Test Hospital', floor: '-1', img: 'maps/m01.png', source: 'Map 1' },
      { id: 'm2', name: 'Ground', building: 'Test Hospital', floor: '0', img: 'maps/m02.png' },
    ],
    devices: [
      { mapId: 'm1', type: 'pc', x: 0.1, y: 0.2 },
      { mapId: 'm1', type: 'mfp', x: 0.3, y: 0.2 },
      { mapId: 'm2', type: 'cam', x: 0.5, y: 0.5 },
    ],
  };
  zip.addFile(`${top}data.json`, Buffer.from(JSON.stringify(d)));
  const images = Object.keys(files).length ? files : { 'maps/m01.png': PNG, 'maps/m02.png': PNG };
  Object.entries(images).forEach(([name, buf]) => zip.addFile(`${top}${name}`, buf));
  return zip.toBuffer();
}

async function admin() {
  const agent = request.agent(app);
  await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
  return agent;
}
const upload = (agent, buf, name = 'maps.zip') => agent.post('/api/maps/import').attach('package', buf, name);
const count = (sql, ...args) => db.prepare(sql).get(...args).c;

function cleanup() {
  const loc = db.prepare("SELECT id FROM locations WHERE name = 'Test Hospital'").get();
  if (!loc) return;
  const places = db.prepare('SELECT id FROM places WHERE location_id = ?').all(loc.id).map((p) => p.id);
  places.forEach((pid) => {
    db.prepare('DELETE FROM devices WHERE place_id = ?').run(pid);
    db.prepare('DELETE FROM floor_maps WHERE place_id = ?').run(pid);
  });
  db.prepare('DELETE FROM places WHERE location_id = ?').run(loc.id);
  db.prepare('DELETE FROM locations WHERE id = ?').run(loc.id);
}

beforeEach(cleanup);
after(() => { cleanup(); fs.rmSync(config.uploadsDir, { recursive: true, force: true }); });

describe('Maps package import', () => {
  it('creates the building, its places, maps and devices', async () => {
    const res = await upload(await admin(), makePackage());
    assert.strictEqual(res.status, 201, res.text);
    assert.deepStrictEqual({ maps: res.body.maps, devices: res.body.devices, locations: res.body.locations }, { maps: 2, devices: 3, locations: ['Test Hospital'] });
    const types = db.prepare(`SELECT d.type FROM devices d JOIN places p ON d.place_id = p.id JOIN locations l ON p.location_id = l.id
                              WHERE l.name = 'Test Hospital' ORDER BY d.id`).all().map((r) => r.type);
    assert.deepStrictEqual(types, ['pc', 'printer & scanner', 'camera']);
  });

  it('is safe to import twice (existing maps are skipped)', async () => {
    const agent = await admin();
    await upload(agent, makePackage());
    const res = await upload(agent, makePackage());
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.maps, 0);
    assert.strictEqual(res.body.skipped.length, 2);
    assert.strictEqual(count("SELECT COUNT(*) AS c FROM floor_maps m JOIN places p ON m.place_id = p.id JOIN locations l ON p.location_id = l.id WHERE l.name = 'Test Hospital'"), 2);
  });

  it('accepts a package without a top folder', async () => {
    const res = await upload(await admin(), makePackage({ top: '' }));
    assert.strictEqual(res.status, 201, res.text);
  });

  it('is admin only', async () => {
    db.prepare("DELETE FROM users WHERE username = 'imp_prov'").run();
    db.prepare("INSERT INTO users (username, password_hash, role, location_id) VALUES ('imp_prov', ?, 'provider', 1)").run(hashPassword('password123'));
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'imp_prov', password: 'password123' });
    assert.strictEqual((await upload(agent, makePackage())).status, 403);
    assert.strictEqual((await request(app).post('/api/maps/import')).status, 401);
  });

  it('changes nothing when the package is invalid', async () => {
    const agent = await admin();
    const before = count('SELECT COUNT(*) AS c FROM floor_maps');
    const bad = [
      Buffer.from('not a zip'),
      makePackage({ data: { maps: [], devices: [] } }),
      makePackage({ files: { 'maps/m01.png': PNG } }), // second image missing
      makePackage({ files: { 'maps/m01.png': PNG, 'maps/m02.png': Buffer.from('<svg onload=alert(1)>') } }),
      makePackage({ data: { maps: [{ id: 'm1', name: 'A', img: '../../etc/passwd' }], devices: [] } }),
      makePackage({ data: { maps: [{ id: 'm1', name: 'A', img: 'maps/m01.png' }], devices: [{ mapId: 'm1', type: 'toaster', x: 0.1, y: 0.1 }] } }),
      makePackage({ data: { maps: [{ id: 'm1', name: 'A', img: 'maps/m01.png' }], devices: [{ mapId: 'm1', type: 'pc', x: 3, y: 0.1 }] } }),
      makePackage({ data: { maps: [{ id: 'm1', name: 'A', img: 'maps/m01.png' }], devices: [{ mapId: 'nope', type: 'pc', x: 0.1, y: 0.1 }] } }),
    ];
    for (const buf of bad) {
      // eslint-disable-next-line no-await-in-loop
      const res = await upload(agent, buf);
      assert.strictEqual(res.status, 400, res.text);
    }
    assert.strictEqual(count('SELECT COUNT(*) AS c FROM floor_maps'), before);
    assert.strictEqual(db.prepare("SELECT id FROM locations WHERE name = 'Test Hospital'").get(), undefined);
  });
});
