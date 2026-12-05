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
const count = async (sql, ...args) => (await db.get(sql, ...args)).c;

async function cleanup() {
  const loc = await db.get("SELECT id FROM locations WHERE name = 'Test Hospital'");
  if (!loc) return;
  const places = (await db.all('SELECT id FROM places WHERE location_id = ?', loc.id)).map((p) => p.id);
  for (const pid of places) {
    // eslint-disable-next-line no-await-in-loop
    await db.run('DELETE FROM devices WHERE place_id = ?', pid);
    // eslint-disable-next-line no-await-in-loop
    await db.run('DELETE FROM floor_maps WHERE place_id = ?', pid);
  }
  await db.run('DELETE FROM places WHERE location_id = ?', loc.id);
  await db.run('DELETE FROM locations WHERE id = ?', loc.id);
}

beforeEach(cleanup);
after(async () => { await cleanup(); fs.rmSync(config.uploadsDir, { recursive: true, force: true }); });

describe('Maps package import', () => {
  it('creates the building, its places, maps and devices', async () => {
    const res = await upload(await admin(), makePackage());
    assert.strictEqual(res.status, 201, res.text);
    assert.deepStrictEqual({ maps: res.body.maps, devices: res.body.devices, locations: res.body.locations }, { maps: 2, devices: 3, locations: ['Test Hospital'] });
    const types = (await db.all(`SELECT d.type FROM devices d JOIN places p ON d.place_id = p.id JOIN locations l ON p.location_id = l.id
                              WHERE l.name = 'Test Hospital' ORDER BY d.id`)).map((r) => r.type);
    assert.deepStrictEqual(types, ['pc', 'printer & scanner', 'camera']);
  });

  it('is safe to import twice (existing maps are skipped)', async () => {
    const agent = await admin();
    await upload(agent, makePackage());
    const res = await upload(agent, makePackage());
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.maps, 0);
    assert.strictEqual(res.body.skipped.length, 2);
    assert.strictEqual(await count("SELECT COUNT(*) AS c FROM floor_maps m JOIN places p ON m.place_id = p.id JOIN locations l ON p.location_id = l.id WHERE l.name = 'Test Hospital'"), 2);
  });

  it('accepts a package without a top folder', async () => {
    const res = await upload(await admin(), makePackage({ top: '' }));
    assert.strictEqual(res.status, 201, res.text);
  });

  it('is admin only', async () => {
    await db.run("DELETE FROM users WHERE username = 'imp_prov'");
    await db.run("INSERT INTO users (username, password_hash, role, location_id) VALUES ('imp_prov', ?, 'provider', 1)", hashPassword('password123'));
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'imp_prov', password: 'password123' });
    assert.strictEqual((await upload(agent, makePackage())).status, 403);
    assert.strictEqual((await request(app).post('/api/maps/import')).status, 401);
  });

  it('changes nothing when the package is invalid', async () => {
    const agent = await admin();
    const before = await count('SELECT COUNT(*) AS c FROM floor_maps');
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
    assert.strictEqual(await count('SELECT COUNT(*) AS c FROM floor_maps'), before);
    assert.strictEqual(await db.get("SELECT id FROM locations WHERE name = 'Test Hospital'"), undefined);
  });
});
