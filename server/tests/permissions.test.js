/**
 * Roles made of separate permissions, given per location.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');

async function login(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  assert.strictEqual(res.status, 200, `login ${username}`);
  return agent;
}
const admin = () => login('admin', 'admin123');
let n = 0;

async function setup() {
  n += 1;
  const a = await admin();
  const locA = (await a.post('/api/locations').send({ name: `Perm A ${n}` })).body.id;
  const locB = (await a.post('/api/locations').send({ name: `Perm B ${n}` })).body.id;
  const placeA = (await a.post('/api/places').send({ location_id: locA, name: 'Floor' })).body.id;
  const placeB = (await a.post('/api/places').send({ location_id: locB, name: 'Floor' })).body.id;
  return { a, locA, locB, placeA, placeB };
}

async function makeUser(a, access) {
  n += 1;
  const username = `perm${n}`;
  const res = await a.post('/api/users').send({ username, password: 'Start-pass1', role: 'user', access });
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  await db.run('UPDATE users SET must_change_password = FALSE WHERE id = ?', res.body.id);
  return { id: res.body.id, agent: await login(username, 'Start-pass1') };
}

describe('Roles per location', () => {
  it('admins create roles from separate permissions', async () => {
    const a = await admin();
    const res = await a.post('/api/roles').send({ name: `Device clerk ${Date.now()}`, base: 'user', permissions: ['devices.view', 'devices.create', 'nope.x'] });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.body.permissions, ['devices.view', 'devices.create']);
    const list = (await a.get('/api/roles')).body;
    assert.ok(list.roles.some((r) => r.name === 'viewer' && r.built_in));
    assert.ok(list.screens.devices.includes('delete'));
    const builtIn = list.roles.find((r) => r.name === 'viewer');
    assert.strictEqual((await a.delete(`/api/roles/${builtIn.id}`)).status, 400);
  });

  it('a user can edit devices in one location and only see them in another', async () => {
    const { a, locA, locB, placeA, placeB } = await setup();
    const editor = (await a.post('/api/roles').send({ name: `Editor ${n}`, base: 'user', permissions: ['devices.view', 'devices.create', 'devices.edit'] })).body;
    const looker = (await a.post('/api/roles').send({ name: `Looker ${n}`, base: 'viewer', permissions: ['devices.view'] })).body;
    const devA = (await a.post('/api/devices').send({ type: 'pc', place_id: placeA })).body.id;
    const devB = (await a.post('/api/devices').send({ type: 'pc', place_id: placeB })).body.id;
    const u = await makeUser(a, [{ location_id: locA, role_id: editor.id }, { location_id: locB, role_id: looker.id }]);

    const seen = (await u.agent.get('/api/devices')).body.map((d) => d.id);
    assert.ok(seen.includes(devA) && seen.includes(devB));
    assert.strictEqual((await u.agent.put(`/api/devices/${devA}`).send({ model: 'X' })).status, 200);
    assert.strictEqual((await u.agent.put(`/api/devices/${devB}`).send({ model: 'X' })).status, 403);
    assert.strictEqual((await u.agent.post('/api/devices').send({ type: 'pc', place_id: placeB })).status, 403);
    assert.strictEqual((await u.agent.delete(`/api/devices/${devA}`)).status, 403);
    // Screens outside the role are closed.
    assert.strictEqual((await u.agent.get('/api/todos')).status, 403);

    const me = (await u.agent.get('/api/me')).body;
    assert.deepStrictEqual(me.access.byLocation[locB], ['devices.view']);
  });

  it('a role with everything except deleting', async () => {
    const { a, locA, placeA } = await setup();
    const { ALL } = require('../lib/permissions'); // eslint-disable-line global-require
    const role = (await a.post('/api/roles').send({ name: `No delete ${n}`, base: 'provider', permissions: ALL.filter((p) => !p.endsWith('.delete')) })).body;
    const u = await makeUser(a, [{ location_id: locA, role_id: role.id }]);
    const dev = (await u.agent.post('/api/devices').send({ type: 'pc', place_id: placeA }));
    assert.strictEqual(dev.status, 201);
    assert.strictEqual((await u.agent.delete(`/api/devices/${dev.body.id}`)).status, 403);
    const todo = await u.agent.post('/api/todos').send({ text: 'x', location_id: locA });
    assert.strictEqual(todo.status, 201);
    assert.strictEqual((await u.agent.delete(`/api/todos/${todo.body.id}`)).status, 403);
  });

  it('a requester can only open tickets and sees only their own', async () => {
    const { a, locA } = await setup();
    const requester = (await a.get('/api/roles')).body.roles.find((r) => r.name === 'requester');
    const u = await makeUser(a, [{ location_id: locA, role_id: requester.id }]);
    const other = await a.post('/api/tickets').send({ title: 'Someone else', description: 'x', location_id: locA });
    assert.strictEqual(other.status, 201, JSON.stringify(other.body));
    const mine = await u.agent.post('/api/tickets').send({ title: 'Printer jam', description: 'Paper stuck', location_id: locA });
    assert.strictEqual(mine.status, 201, JSON.stringify(mine.body));
    const list = (await u.agent.get('/api/tickets')).body;
    const ids = (list.tickets || list).map((t) => t.id);
    assert.ok(ids.includes(mine.body.id));
    assert.ok(!ids.includes(other.body.id));
    assert.strictEqual((await u.agent.get('/api/devices')).status, 403);
    assert.strictEqual((await u.agent.get('/api/maps')).status, 403);
  });

  it('the stored single role follows the strongest role given', async () => {
    const { a, locA, locB } = await setup();
    const roles = (await a.get('/api/roles')).body.roles;
    const id = (name) => roles.find((r) => r.name === name).id;
    const u = await makeUser(a, [{ location_id: locA, role_id: id('viewer') }, { location_id: locB, role_id: id('provider') }]);
    const row = await db.get('SELECT role FROM users WHERE id = ?', u.id);
    assert.strictEqual(row.role, 'provider');
  });
});
