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

const MAIN_LOC = async () => (await db.get("SELECT id FROM locations WHERE name = 'Main Office'")).id;
const mainPlace = async () => (await db.get('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1', await MAIN_LOC())).id;

async function branch() {
  let loc = await db.get("SELECT id FROM locations WHERE name = 'Branch'");
  if (!loc) {
    const lastInsertRowid = await db.insert("INSERT INTO locations (name) VALUES ('Branch')");
    await db.run("INSERT INTO places (location_id, name) VALUES (?, 'Branch Floor')", lastInsertRowid);
    loc = { id: lastInsertRowid };
  }
  return { locId: loc.id, placeId: (await db.get('SELECT id FROM places WHERE location_id = ?', loc.id)).id };
}

async function secondMainPlace() {
  const lid = await MAIN_LOC();
  let p = await db.get("SELECT id FROM places WHERE location_id = ? AND name = 'Floor 2'", lid);
  if (!p) p = { id: await db.insert("INSERT INTO places (location_id, name) VALUES (?, 'Floor 2')", lid) };
  return p.id;
}

async function makeUser(username, role, locationId) {
  await db.run('DELETE FROM users WHERE username = ?', username);
  return await db.insert('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)', username, hashPassword('password123'), role, locationId);
}

async function as(username, password = 'password123') {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  assert.strictEqual(res.status, 200, `login ${username}`);
  return agent;
}

const admin = async () => await as('admin', 'admin123');

async function createMap(agent, placeId, extra = {}) {
  const res = await agent.post('/api/maps')
    .field('place_id', String(placeId))
    .field('name', extra.name || 'Ground floor')
    .field('floor', extra.floor || '0')
    .attach('image', extra.file || PNG, extra.filename || 'plan.png');
  return res;
}

const addDevice = async (placeId, type = 'pc', x = null, y = null) =>
  await db.insert('INSERT INTO devices (type, status, place_id, map_x, map_y) VALUES (?, ?, ?, ?, ?)', type, 'active', placeId, x, y);

beforeEach(async () => {
  await db.run('DELETE FROM floor_map_access');
  await db.run('DELETE FROM floor_maps');
  await db.run('DELETE FROM components');
  await db.run('DELETE FROM device_links');
  await db.run('DELETE FROM device_specs');
  await db.run('DELETE FROM devices');
});

after(() => fs.rmSync(config.uploadsDir, { recursive: true, force: true }));

describe('Map upload', () => {
  it('creates a map from a PNG and stores its real size', async () => {
    const res = await createMap(await admin(), await mainPlace());
    assert.strictEqual(res.status, 201, res.text);
    assert.strictEqual(res.body.image_width, 2);
    assert.strictEqual(res.body.image_height, 2);
    assert.strictEqual(res.body.permission, 'edit');
    const row = await db.get('SELECT image_file FROM floor_maps WHERE id = ?', res.body.id);
    assert.match(row.image_file, /^[0-9a-f-]{36}\.png$/, 'random server-side file name');
  });

  it('rejects files that are not images even with an image name and MIME type', async () => {
    const res = await createMap(await admin(), await mainPlace(), { file: Buffer.from('<script>alert(1)</script>'), filename: 'evil.png' });
    assert.strictEqual(res.status, 400);
  });

  it('rejects an image that is too large', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(config.maxMapImageBytes + 1)]);
    const res = await createMap(await admin(), await mainPlace(), { file: big });
    assert.strictEqual(res.status, 400);
  });

  it('allows only one map per place', async () => {
    const agent = await admin();
    assert.strictEqual((await createMap(agent, await mainPlace())).status, 201);
    assert.strictEqual((await createMap(agent, await mainPlace())).status, 400);
  });

  it('does not let a user upload a map for another location', async () => {
    await makeUser('m_user', 'user', await MAIN_LOC());
    const res = await createMap(await as('m_user'), (await branch()).placeId);
    assert.strictEqual(res.status, 403);
  });

  it('does not let a viewer upload maps', async () => {
    await makeUser('m_viewer', 'viewer', await MAIN_LOC());
    const res = await createMap(await as('m_viewer'), await mainPlace());
    assert.strictEqual(res.status, 403);
  });
});

describe('Map visibility and access', () => {
  it('lists only maps the user can see', async () => {
    const agent = await admin();
    await createMap(agent, await mainPlace(), { name: 'Main map' });
    await createMap(agent, (await branch()).placeId, { name: 'Branch map' });
    await makeUser('m_user', 'user', await MAIN_LOC());
    const res = await (await as('m_user')).get('/api/maps');
    assert.deepStrictEqual(res.body.map((m) => m.name), ['Main map']);
  });

  it('hides another location map and its image (404, not 403)', async () => {
    const id = (await createMap(await admin(), (await branch()).placeId)).body.id;
    await makeUser('m_user', 'user', await MAIN_LOC());
    const u = await as('m_user');
    assert.strictEqual((await u.get(`/api/maps/${id}`)).status, 404);
    assert.strictEqual((await u.get(`/api/maps/${id}/image`)).status, 404);
  });

  it('serves the image only to logged-in users with access', async () => {
    const id = (await createMap(await admin(), await mainPlace())).body.id;
    assert.strictEqual((await request(app).get(`/api/maps/${id}/image`)).status, 401);
    await makeUser('m_viewer', 'viewer', await MAIN_LOC());
    const res = await (await as('m_viewer')).get(`/api/maps/${id}/image`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /image\/png/);
  });

  it('an explicit grant opens another location map, and "none" closes a map', async () => {
    const agent = await admin();
    const branchMap = (await createMap(agent, (await branch()).placeId)).body.id;
    const mainMap = (await createMap(agent, await mainPlace())).body.id;
    const uid = await makeUser('m_user', 'user', await MAIN_LOC());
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
    const id = (await createMap(agent, await mainPlace())).body.id;
    const uid = await makeUser('m_viewer', 'viewer', await MAIN_LOC());
    await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: uid, permission: 'edit' }] });
    const v = await as('m_viewer');
    assert.strictEqual((await v.get(`/api/maps/${id}`)).body.map.permission, 'view');
    assert.strictEqual((await v.patch(`/api/maps/${id}/positions`).send({ positions: [] })).status, 403);
  });

  it('only admins manage access and delete maps', async () => {
    const id = (await createMap(await admin(), await mainPlace())).body.id;
    await makeUser('m_prov', 'provider', await MAIN_LOC());
    const p = await as('m_prov');
    assert.strictEqual((await p.get(`/api/maps/${id}/access`)).status, 403);
    assert.strictEqual((await p.put(`/api/maps/${id}/access`).send({ grants: [] })).status, 403);
    assert.strictEqual((await p.delete(`/api/maps/${id}`)).status, 403);
  });

  it('rejects invalid access grants', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    assert.strictEqual((await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: 99999, permission: 'view' }] })).status, 400);
    assert.strictEqual((await agent.put(`/api/maps/${id}/access`).send({ grants: [{ user_id: 1, permission: 'owner' }] })).status, 400);
  });

  it('deleting a map removes its file and clears device positions, but keeps devices', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const file = (await db.get('SELECT image_file FROM floor_maps WHERE id = ?', id)).image_file;
    const d = await addDevice(await mainPlace(), 'pc', 0.5, 0.5);
    assert.strictEqual((await agent.delete(`/api/maps/${id}`)).status, 204);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(`${config.uploadsDir}/${file}`));
    const row = await db.get('SELECT map_x FROM devices WHERE id = ?', d);
    assert.strictEqual(row.map_x, null);
  });
});

describe('Positions', () => {
  it('moves several devices in one request', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const a = await addDevice(await mainPlace());
    const b = await addDevice(await mainPlace());
    const res = await agent.patch(`/api/maps/${id}/positions`).send({ positions: [
      { device_id: a, x: 0.1, y: 0.2 }, { device_id: b, x: 0.3, y: 0.4 },
    ] });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(await db.get('SELECT map_x, map_y FROM devices WHERE id = ?', b), { map_x: 0.3, map_y: 0.4 });
  });

  it('rejects positions outside the drawing and is all-or-nothing', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const a = await addDevice(await mainPlace());
    const res = await agent.patch(`/api/maps/${id}/positions`).send({ positions: [
      { device_id: a, x: 0.1, y: 0.1 }, { device_id: a, x: 2, y: 0.1 },
    ] });
    assert.strictEqual(res.status, 400);
    assert.strictEqual((await db.get('SELECT map_x FROM devices WHERE id = ?', a)).map_x, null);
  });

  it('removes a device from the drawing with null x/y', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const a = await addDevice(await mainPlace(), 'pc', 0.5, 0.5);
    await agent.patch(`/api/maps/${id}/positions`).send({ positions: [{ device_id: a, x: null, y: null }] });
    assert.strictEqual((await db.get('SELECT map_x FROM devices WHERE id = ?', a)).map_x, null);
  });

  it('moves a device to another map of the same location and keeps its links', async () => {
    const agent = await admin();
    const m1 = (await createMap(agent, await mainPlace())).body.id;
    const p2 = await secondMainPlace();
    const m2 = (await createMap(agent, p2, { name: 'Floor 2' })).body.id;
    const pc = await addDevice(await mainPlace(), 'pc');
    const printer = await addDevice(await mainPlace(), 'printer');
    await agent.patch(`/api/maps/${m1}/devices/${printer}`).send({ parents: [pc] });
    const res = await agent.patch(`/api/maps/${m2}/positions`).send({ positions: [{ device_id: printer, x: 0.5, y: 0.5 }] });
    assert.strictEqual(res.status, 200);
    assert.strictEqual((await db.get('SELECT place_id FROM devices WHERE id = ?', printer)).place_id, p2);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM device_links WHERE child_id = ?', printer)).c, 1);
  });

  it('does not let a user pull a device from another location onto their map', async () => {
    const agent = await admin();
    await createMap(agent, (await branch()).placeId);
    const mine = (await createMap(agent, await mainPlace())).body.id;
    const foreign = await addDevice((await branch()).placeId);
    await makeUser('m_user', 'user', await MAIN_LOC());
    const res = await (await as('m_user')).patch(`/api/maps/${mine}/positions`).send({ positions: [{ device_id: foreign, x: 0.5, y: 0.5 }] });
    assert.strictEqual(res.status, 403);
  });
});

describe('Devices on a map', () => {
  it('creates a device at a position', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const res = await agent.post(`/api/maps/${id}/devices`).send({ type: 'pc', label: 'Reception PC', x: 0.25, y: 0.75 });
    assert.strictEqual(res.status, 201, res.text);
    assert.strictEqual(res.body.category, 'main');
    assert.strictEqual(res.body.map_x, 0.25);
  });

  it('rejects unknown device types', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    assert.strictEqual((await agent.post(`/api/maps/${id}/devices`).send({ type: 'toaster' })).status, 400);
  });

  it('saves specs, internet source and dependent links', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const pc = await addDevice(await mainPlace(), 'pc');
    const point = await addDevice(await mainPlace(), 'internet point');
    const printer = await addDevice(await mainPlace(), 'printer');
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
    const id = (await createMap(agent, await mainPlace())).body.id;
    const pc = await addDevice(await mainPlace(), 'pc');
    const pc2 = await addDevice(await mainPlace(), 'pc');
    const printer = await addDevice(await mainPlace(), 'printer');
    const foreign = await addDevice((await branch()).placeId, 'pc');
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
    const id = (await createMap(agent, await mainPlace())).body.id;
    const other = await addDevice(await secondMainPlace(), 'pc');
    assert.strictEqual((await agent.patch(`/api/maps/${id}/devices/${other}`).send({ label: 'x' })).status, 404);
  });

  it('cleans specs, links and installed components when a device is deleted', async () => {
    const agent = await admin();
    const id = (await createMap(agent, await mainPlace())).body.id;
    const pc = await addDevice(await mainPlace(), 'pc');
    const printer = await addDevice(await mainPlace(), 'printer');
    await agent.patch(`/api/maps/${id}/devices/${pc}`).send({ specs: [{ key: 'RAM', value: '8GB' }] });
    await agent.patch(`/api/maps/${id}/devices/${printer}`).send({ parents: [pc] });
    const comp = (await agent.post('/api/components').send({ location_id: await MAIN_LOC(), name: 'RAM', device_id: pc })).body.id;
    assert.strictEqual((await agent.delete(`/api/devices/${pc}`)).status, 204);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM device_specs WHERE device_id = ?', pc)).c, 0);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM device_links WHERE parent_id = ?', pc)).c, 0);
    assert.strictEqual((await db.get('SELECT device_id FROM components WHERE id = ?', comp)).device_id, null);
  });
});

describe('Components', () => {
  it('installs and removes a component on a main device', async () => {
    const agent = await admin();
    const pc = await addDevice(await mainPlace(), 'pc');
    const c = (await agent.post('/api/components').send({ location_id: await MAIN_LOC(), name: 'RAM', kind: 'internal', spec: '8GB DDR4' })).body;
    assert.strictEqual(c.device_id, null);
    let res = await agent.patch(`/api/components/${c.id}`).send({ device_id: pc });
    assert.strictEqual(res.body.device_id, pc);
    res = await agent.patch(`/api/components/${c.id}`).send({ device_id: null });
    assert.strictEqual(res.body.device_id, null);
  });

  it('refuses components on non-main devices or devices in another location', async () => {
    const agent = await admin();
    const printer = await addDevice(await mainPlace(), 'printer');
    const foreignPc = await addDevice((await branch()).placeId, 'pc');
    const c = (await agent.post('/api/components').send({ location_id: await MAIN_LOC(), name: 'Mouse', kind: 'external' })).body;
    assert.strictEqual((await agent.patch(`/api/components/${c.id}`).send({ device_id: printer })).status, 400);
    assert.strictEqual((await agent.patch(`/api/components/${c.id}`).send({ device_id: foreignPc })).status, 400);
  });

  it('keeps inventories separate per location', async () => {
    const agent = await admin();
    await agent.post('/api/components').send({ location_id: (await branch()).locId, name: 'Disk' });
    await makeUser('m_user', 'user', await MAIN_LOC());
    const u = await as('m_user');
    assert.strictEqual((await u.get(`/api/components?location_id=${(await branch()).locId}`)).status, 404);
    assert.strictEqual((await u.post('/api/components').send({ location_id: (await branch()).locId, name: 'x' })).status, 404);
  });

  it('viewers can read but not change the inventory', async () => {
    const agent = await admin();
    const c = (await agent.post('/api/components').send({ location_id: await MAIN_LOC(), name: 'Keyboard', kind: 'external' })).body;
    await makeUser('m_viewer', 'viewer', await MAIN_LOC());
    const v = await as('m_viewer');
    assert.strictEqual((await v.get(`/api/components?location_id=${await MAIN_LOC()}`)).status, 200);
    assert.strictEqual((await v.delete(`/api/components/${c.id}`)).status, 403);
  });
});

describe('Device types', () => {
  it('returns categories and keeps devices in sync when a type is renamed', async () => {
    const agent = await admin();
    const types = (await agent.get('/api/device-types')).body;
    assert.strictEqual(types.find((t) => t.name === 'pc').category, 'main');
    const id = await db.insert("INSERT INTO device_types (name) VALUES ('kiosk')");
    const d = await addDevice(await mainPlace(), 'kiosk');
    await agent.put(`/api/device-types/${id}`).send({ name: 'info kiosk', category: 'dependent' });
    assert.strictEqual((await db.get('SELECT type FROM devices WHERE id = ?', d)).type, 'info kiosk');
    assert.strictEqual((await agent.post('/api/device-types').send({ name: 'x', category: 'weird' })).status, 400);
  });
});
