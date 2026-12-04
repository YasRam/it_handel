/**
 * Floor maps: upload, permissions, positions, device details, links, internet source and components.
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const config = require('../config');
const { hashPassword } = require('../db');

// 2x2 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAwMDAxMDAAAAfDgIBNAxT1gAAAABJRU5ErkJggg==',
  'base64'
);

const MAIN_LOC = () => db.prepare("SELECT id FROM locations WHERE name = 'Main Office'").get().id;
const mainPlace = () => db.prepare('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1').get(MAIN_LOC()).id;

function branch() {
  let loc = db.prepare("SELECT id FROM locations WHERE name = 'Branch'").get();
  if (!loc) {
    const { lastInsertRowid } = db.prepare("INSERT INTO locations (name) VALUES ('Branch')").run();
    db.prepare("INSERT INTO places (location_id, name) VALUES (?, 'Branch Floor')").run(lastInsertRowid);
    loc = { id: lastInsertRowid };
  }
  return { locId: loc.id, placeId: db.prepare('SELECT id FROM places WHERE location_id = ?').get(loc.id).id };
}

function secondMainPlace() {
  const lid = MAIN_LOC();
  let p = db.prepare("SELECT id FROM places WHERE location_id = ? AND name = 'Floor 2'").get(lid);
  if (!p) p = { id: db.prepare("INSERT INTO places (location_id, name) VALUES (?, 'Floor 2')").run(lid).lastInsertRowid };
  return p.id;
}

function makeUser(username, role, locationId) {
  db.prepare('DELETE FROM users WHERE username = ?').run(username);
  return db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)')
    .run(username, hashPassword('password123'), role, locationId).lastInsertRowid;
}

async function as(username, password = 'password123') {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  assert.strictEqual(res.status, 200, `login ${username}`);
  return agent;
}

const admin = () => as('admin', 'admin123');

async function createMap(agent, placeId, extra = {}) {
  const res = await agent.post('/api/maps')
    .field('place_id', String(placeId))
    .field('name', extra.name || 'Ground floor')
    .field('floor', extra.floor || '0')
    .attach('image', extra.file || PNG, extra.filename || 'plan.png');
  return res;
}

const addDevice = (placeId, type = 'pc', x = null, y = null) =>
  db.prepare('INSERT INTO devices (type, status, place_id, map_x, map_y) VALUES (?, ?, ?, ?, ?)')
    .run(type, 'active', placeId, x, y).lastInsertRowid;

beforeEach(() => {
  db.prepare('DELETE FROM floor_map_access').run();
  db.prepare('DELETE FROM floor_maps').run();
  db.prepare('DELETE FROM components').run();
  db.prepare('DELETE FROM device_links').run();
  db.prepare('DELETE FROM device_specs').run();
  db.prepare('DELETE FROM devices').run();
});

after(() => fs.rmSync(config.uploadsDir, { recursive: true, force: true }));

describe('Map upload', () => {
  it('creates a map from a PNG and stores its real size', async () => {
    const res = await createMap(await admin(), mainPlace());
    assert.strictEqual(res.status, 201, res.text);
    assert.strictEqual(res.body.image_width, 2);
    assert.strictEqual(res.body.image_height, 2);
    assert.strictEqual(res.body.permission, 'edit');
    const row = db.prepare('SELECT image_file FROM floor_maps WHERE id = ?').get(res.body.id);
    assert.match(row.image_file, /^[0-9a-f-]{36}\.png$/, 'random server-side file name');
  });

  it('rejects files that are not images even with an image name and MIME type', async () => {
    const res = await createMap(await admin(), mainPlace(), { file: Buffer.from('<script>alert(1)</script>'), filename: 'evil.png' });
    assert.strictEqual(res.status, 400);
  });

  it('rejects an image that is too large', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(config.maxMapImageBytes + 1)]);
    const res = await createMap(await admin(), mainPlace(), { file: big });
    assert.strictEqual(res.status, 400);
  });

  it('allows only one map per place', async () => {
    const agent = await admin();
    assert.strictEqual((await createMap(agent, mainPlace())).status, 201);
    assert.strictEqual((await createMap(agent, mainPlace())).status, 400);
  });

  it('does not let a user upload a map for another location', async () => {
    makeUser('m_user', 'user', MAIN_LOC());
    const res = await createMap(await as('m_user'), branch().placeId);
    assert.strictEqual(res.status, 403);
  });

  it('does not let a viewer upload maps', async () => {
    makeUser('m_viewer', 'viewer', MAIN_LOC());
    const res = await createMap(await as('m_viewer'), mainPlace());
    assert.strictEqual(res.status, 403);
  });
});

describe('Map visibility and access', () => {
  it('lists only maps the user can see', async () => {
    const agent = await admin();
    await createMap(agent, mainPlace(), { name: 'Main map' });
    await createMap(agent, branch().placeId, { name: 'Branch map' });
    makeUser('m_user', 'user', MAIN_LOC());
    const res = await (await as('m_user')).get('/api/maps');
    assert.deepStrictEqual(res.body.map((m) => m.name), ['Main map']);
  });

  it('hides another location map and its image (404, not 403)', async () => {
    const id = (await createMap(await admin(), branch().placeId)).body.id;
    makeUser('m_user', 'user', MAIN_LOC());
    const u = await as('m_user');
    assert.strictEqual((await u.get(`/api/maps/${id}`)).status, 404);
    assert.strictEqual((await u.get(`/api/maps/${id}/image`)).status, 404);
  });

  it('serves the image only to logged-in users with access', async () => {
    const id = (await createMap(await admin(), mainPlace())).body.id;
    assert.strictEqual((await request(app).get(`/api/maps/${id}/image`)).status, 401);
    makeUser('m_viewer', 'viewer', MAIN_LOC());
    const res = await (await as('m_viewer')).get(`/api/maps/${id}/image`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /image\/png/);
  });

  it('an explicit grant opens another location map, and "none" closes a map', async () => {
    const agent = await admin();
    const branchMap = (await createMap(agent, branch().placeId)).body.id;
    const mainMap = (await createMap(agent, mainPlace())).body.id;
    const uid = makeUser('m_user', 'user', MAIN_LOC());
    const r = await agent.put(`/api/maps/${branchMap}/access`).send({ grants: [{ user_id: uid, permission: 'view' }] });
    assert.strictEqual(r.status, 204);
    await agent.put(`/api/maps/${mainMap}/access`).send({ grants: [{ user_id: uid, permission: 'none' }] });
    const u = await as('m_user');
    const list = (await u.get('/api/maps')).body;
    assert.deepStrictEqual(list.map((m) => [m.id, m.permission]), [[branchMap, 'view']]);
    assert.strictEqual((await u.patch(`/api/maps/${branchMap}`).send({ name: 'x' })).status, 403);
  });

  it('never gives a viewer edit rights, even with an explicit edit grant', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const uid = makeUser('m_viewer', 'viewer', MAIN_LOC());
    await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: uid, permission: 'edit' }] });
    const v = await as('m_viewer');
    assert.strictEqual((await v.get(`/api/maps/${id}`)).body.map.permission, 'view');
    assert.strictEqual((await v.patch(`/api/maps/${id}/positions`).send({ positions: [] })).status, 403);
  });

  it('only admins manage access and delete maps', async () => {
    const id = (await createMap(await admin(), mainPlace())).body.id;
    makeUser('m_prov', 'provider', MAIN_LOC());
    const p = await as('m_prov');
    assert.strictEqual((await p.get(`/api/maps/${id}/access`)).status, 403);
    assert.strictEqual((await p.put(`/api/maps/${id}/access`).send({ grants: [] })).status, 403);
    assert.strictEqual((await p.delete(`/api/maps/${id}`)).status, 403);
  });

  it('rejects invalid access grants', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    assert.strictEqual((await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: 99999, permission: 'view' }] })).status, 400);
    assert.strictEqual((await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: 1, permission: 'owner' }] })).status, 400);
  });

  it('deleting a map removes its file and clears device positions, but keeps devices', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const file = db.prepare('SELECT image_file FROM floor_maps WHERE id = ?').get(id).image_file;
    const d = addDevice(mainPlace(), 'pc', 0.5, 0.5);
    assert.strictEqual((await agent.delete(`/api/maps/${id}`)).status, 204);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(`${config.uploadsDir}/${file}`));
    const row = db.prepare('SELECT map_x FROM devices WHERE id = ?').get(d);
    assert.strictEqual(row.map_x, null);
  });
});

describe('Positions', () => {
  it('moves several devices in one request', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const a = addDevice(mainPlace());
    const b = addDevice(mainPlace());
    const res = await agent.patch(`/api/maps/${id}/positions`).send({ positions: [
      { device_id: a, x: 0.1, y: 0.2 }, { device_id: b, x: 0.3, y: 0.4 },
    ] });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(db.prepare('SELECT map_x, map_y FROM devices WHERE id = ?').get(b), { map_x: 0.3, map_y: 0.4 });
  });

  it('rejects positions outside the drawing and is all-or-nothing', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const a = addDevice(mainPlace());
    const res = await agent.patch(`/api/maps/${id}/positions`).send({ positions: [
      { device_id: a, x: 0.1, y: 0.1 }, { device_id: a, x: 2, y: 0.1 },
    ] });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(db.prepare('SELECT map_x FROM devices WHERE id = ?').get(a).map_x, null);
  });

  it('removes a device from the drawing with null x/y', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const a = addDevice(mainPlace(), 'pc', 0.5, 0.5);
    await agent.patch(`/api/maps/${id}/positions`).send({ positions: [{ device_id: a, x: null, y: null }] });
    assert.strictEqual(db.prepare('SELECT map_x FROM devices WHERE id = ?').get(a).map_x, null);
  });

  it('moves a device to another map of the same location and keeps its links', async () => {
    const agent = await admin();
    const m1 = (await createMap(agent, mainPlace())).body.id;
    const p2 = secondMainPlace();
    const m2 = (await createMap(agent, p2, { name: 'Floor 2' })).body.id;
    const pc = addDevice(mainPlace(), 'pc');
    const printer = addDevice(mainPlace(), 'printer');
    await agent.patch(`/api/maps/${m1}/devices/${printer}`).send({ parents: [pc] });
    const res = await agent.patch(`/api/maps/${m2}/positions`).send({ positions: [{ device_id: printer, x: 0.5, y: 0.5 }] });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(db.prepare('SELECT place_id FROM devices WHERE id = ?').get(printer).place_id, p2);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM device_links WHERE child_id = ?').get(printer).c, 1);
  });

  it('does not let a user pull a device from another location onto their map', async () => {
    const agent = await admin();
    await createMap(agent, branch().placeId);
    const mine = (await createMap(agent, mainPlace())).body.id;
    const foreign = addDevice(branch().placeId);
    makeUser('m_user', 'user', MAIN_LOC());
    const res = await (await as('m_user')).patch(`/api/maps/${mine}/positions`).send({ positions: [{ device_id: foreign, x: 0.5, y: 0.5 }] });
    assert.strictEqual(res.status, 403);
  });
});

describe('Devices on a map', () => {
  it('creates a device at a position', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const res = await agent.post(`/api/maps/${id}/devices`).send({ type: 'pc', label: 'Reception PC', x: 0.25, y: 0.75 });
    assert.strictEqual(res.status, 201, res.text);
    assert.strictEqual(res.body.category, 'main');
    assert.strictEqual(res.body.map_x, 0.25);
  });

  it('rejects unknown device types', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    assert.strictEqual((await agent.post(`/api/maps/${id}/devices`).send({ type: 'toaster' })).status, 400);
  });

  it('saves specs, internet source and dependent links', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const pc = addDevice(mainPlace(), 'pc');
    const point = addDevice(mainPlace(), 'internet point');
    const printer = addDevice(mainPlace(), 'printer');
    let res = await agent.patch(`/api/maps/${id}/devices/${pc}`).send({
      specs: [{ key: 'CPU', value: 'Core i5' }, { key: 'RAM', value: '8GB' }, { key: '', value: 'ignored' }],
      net_type: 'cable', net_via_id: point,
    });
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(res.body.specs, [{ key: 'CPU', value: 'Core i5' }, { key: 'RAM', value: '8GB' }]);
    assert.strictEqual(res.body.net_via_id, point);
    res = await agent.patch(`/api/maps/${id}/devices/${printer}`).send({ parents: [pc] });
    assert.deepStrictEqual(res.body.parents, [pc]);
    const map = (await agent.get(`/api/maps/${id}`)).body;
    assert.strictEqual(map.devices.length, 3);
  });

  it('validates link and internet source rules', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const pc = addDevice(mainPlace(), 'pc');
    const pc2 = addDevice(mainPlace(), 'pc');
    const printer = addDevice(mainPlace(), 'printer');
    const foreign = addDevice(branch().placeId, 'pc');
    const bad = async (deviceId, body) => assert.strictEqual((await agent.patch(`/api/maps/${id}/devices/${deviceId}`).send(body)).status, 400, JSON.stringify(body));
    await bad(pc, { parents: [pc2] }); // main devices do not depend on others
    await bad(printer, { parents: [printer] });
    await bad(printer, { parents: [foreign] }); // other location
    await bad(pc, { net_via_id: pc2 }); // not a network device
    await bad(pc, { net_type: 'satellite' });
    await bad(pc, { specs: Array.from({ length: 51 }, (_, i) => ({ key: `k${i}`, value: 'v' })) });
  });

  it('does not edit a device that is not on this map', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const other = addDevice(secondMainPlace(), 'pc');
    assert.strictEqual((await agent.patch(`/api/maps/${id}/devices/${other}`).send({ label: 'x' })).status, 404);
  });

  it('cleans specs, links and installed components when a device is deleted', async () => {
    const agent = await admin();
    const id = (await createMap(agent, mainPlace())).body.id;
    const pc = addDevice(mainPlace(), 'pc');
    const printer = addDevice(mainPlace(), 'printer');
    await agent.patch(`/api/maps/${id}/devices/${pc}`).send({ specs: [{ key: 'RAM', value: '8GB' }] });
    await agent.patch(`/api/maps/${id}/devices/${printer}`).send({ parents: [pc] });
    const comp = (await agent.post('/api/components').send({ location_id: MAIN_LOC(), name: 'RAM', device_id: pc })).body.id;
    assert.strictEqual((await agent.delete(`/api/devices/${pc}`)).status, 204);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM device_specs WHERE device_id = ?').get(pc).c, 0);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM device_links WHERE parent_id = ?').get(pc).c, 0);
    assert.strictEqual(db.prepare('SELECT device_id FROM components WHERE id = ?').get(comp).device_id, null);
  });
});

describe('Components', () => {
  it('installs and removes a component on a main device', async () => {
    const agent = await admin();
    const pc = addDevice(mainPlace(), 'pc');
    const c = (await agent.post('/api/components').send({ location_id: MAIN_LOC(), name: 'RAM', kind: 'internal', spec: '8GB DDR4' })).body;
    assert.strictEqual(c.device_id, null);
    let res = await agent.patch(`/api/components/${c.id}`).send({ device_id: pc });
    assert.strictEqual(res.body.device_id, pc);
    res = await agent.patch(`/api/components/${c.id}`).send({ device_id: null });
    assert.strictEqual(res.body.device_id, null);
  });

  it('refuses components on non-main devices or devices in another location', async () => {
    const agent = await admin();
    const printer = addDevice(mainPlace(), 'printer');
    const foreignPc = addDevice(branch().placeId, 'pc');
    const c = (await agent.post('/api/components').send({ location_id: MAIN_LOC(), name: 'Mouse', kind: 'external' })).body;
    assert.strictEqual((await agent.patch(`/api/components/${c.id}`).send({ device_id: printer })).status, 400);
    assert.strictEqual((await agent.patch(`/api/components/${c.id}`).send({ device_id: foreignPc })).status, 400);
  });

  it('keeps inventories separate per location', async () => {
    const agent = await admin();
    await agent.post('/api/components').send({ location_id: branch().locId, name: 'Disk' });
    makeUser('m_user', 'user', MAIN_LOC());
    const u = await as('m_user');
    assert.strictEqual((await u.get(`/api/components?location_id=${branch().locId}`)).status, 404);
    assert.strictEqual((await u.post('/api/components').send({ location_id: branch().locId, name: 'x' })).status, 404);
  });

  it('viewers can read but not change the inventory', async () => {
    const agent = await admin();
    const c = (await agent.post('/api/components').send({ location_id: MAIN_LOC(), name: 'Keyboard', kind: 'external' })).body;
    makeUser('m_viewer', 'viewer', MAIN_LOC());
    const v = await as('m_viewer');
    assert.strictEqual((await v.get(`/api/components?location_id=${MAIN_LOC()}`)).status, 200);
    assert.strictEqual((await v.delete(`/api/components/${c.id}`)).status, 403);
  });
});

describe('Device types', () => {
  it('returns categories and keeps devices in sync when a type is renamed', async () => {
    const agent = await admin();
    const types = (await agent.get('/api/device-types')).body;
    assert.strictEqual(types.find((t) => t.name === 'pc').category, 'main');
    const id = db.prepare("INSERT INTO device_types (name) VALUES ('kiosk')").run().lastInsertRowid;
    const d = addDevice(mainPlace(), 'kiosk');
    await agent.put(`/api/device-types/${id}`).send({ name: 'info kiosk', category: 'dependent' });
    assert.strictEqual(db.prepare('SELECT type FROM devices WHERE id = ?').get(d).type, 'info kiosk');
    assert.strictEqual((await agent.post('/api/device-types').send({ name: 'x', category: 'weird' })).status, 400);
  });
});
