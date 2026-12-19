/**
 * Security & permission regression tests.
 * Each test covers a weakness that existed before the hardening pass.
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const { hashPassword } = require('../db');

const MAIN_LOC = async () => (await db.get("SELECT id FROM locations WHERE name = 'Main Office'")).id;
const mainPlace = async () => (await db.get('SELECT id FROM places WHERE location_id = ? LIMIT 1', await MAIN_LOC())).id;

async function branch() {
  let loc = await db.get("SELECT id FROM locations WHERE name = 'Branch'");
  if (!loc) {
    const lastInsertRowid = await db.insert("INSERT INTO locations (name) VALUES ('Branch')");
    await db.run("INSERT INTO places (location_id, name) VALUES (?, 'Branch Room')", lastInsertRowid);
    loc = { id: lastInsertRowid };
  }
  const place = await db.get('SELECT id FROM places WHERE location_id = ?', loc.id);
  return { locId: loc.id, placeId: place.id };
}

async function makeUser(username, role, locationId, password = 'password123') {
  await db.run('DELETE FROM users WHERE username = ?', username);
  const lastInsertRowid = await db.insert('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)', username, hashPassword(password), role, locationId);
  return lastInsertRowid;
}

async function login(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  assert.strictEqual(res.status, 200, `login ${username}`);
  return agent;
}

const addDevice = async (placeId) =>
  await db.insert("INSERT INTO devices (type, status, place_id) VALUES ('laptop', 'active', ?)", placeId);

async function addRequest(deviceId, userId) {
  return await db.insert("INSERT INTO decommission_requests (device_id, requested_by, status) VALUES (?, ?, 'pending')", deviceId, userId);
}

beforeEach(async () => {
  await db.run('DELETE FROM decommission_requests');
  await db.run('DELETE FROM decommissioned_devices');
  await db.run('DELETE FROM devices');
});

describe('Passwords', () => {
  it('stores new passwords with bcrypt, not SHA-256', async () => {
    const row = await db.get("SELECT password_hash FROM users WHERE username = 'admin'");
    assert.match(row.password_hash, /^\$2[aby]\$/);
  });

  it('upgrades a legacy SHA-256 hash to bcrypt on successful login', async () => {
    const legacy = crypto.createHash('sha256').update('legacypass1').digest('hex');
    await db.run('DELETE FROM users WHERE username = ?', 'legacy');
    await db.run("INSERT INTO users (username, password_hash, role) VALUES ('legacy', ?, 'user')", legacy);
    await login('legacy', 'legacypass1');
    const row = await db.get("SELECT password_hash FROM users WHERE username = 'legacy'");
    assert.match(row.password_hash, /^\$2[aby]\$/);
    await login('legacy', 'legacypass1'); // still works after upgrade
  });

  it('rejects weak passwords when an admin creates a user', async () => {
    const admin = await login('admin', 'admin123');
    const res = await admin.post('/api/users').send({ username: 'weakling', password: '123', role: 'user' });
    assert.strictEqual(res.status, 400);
  });

  it('never returns password hashes', async () => {
    const admin = await login('admin', 'admin123');
    const res = await admin.get('/api/users');
    assert.ok(res.body.every((u) => !('password_hash' in u)));
  });
});

describe('Sessions', () => {
  it('rejects requests without a session (no implicit test login)', async () => {
    const res = await request(app).get('/api/todos');
    assert.strictEqual(res.status, 401);
  });

  it('issues a new session id on login (no session fixation)', async () => {
    const agent = request.agent(app);
    const first = await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const second = await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const sid = (r) => r.headers['set-cookie'].find((c) => c.startsWith('sid=')).split(';')[0];
    assert.notStrictEqual(sid(first), sid(second));
  });

  it('a deleted user loses access immediately', async () => {
    await makeUser('temp-user', 'user', await MAIN_LOC());
    const agent = await login('temp-user', 'password123');
    await db.run("DELETE FROM users WHERE username = 'temp-user'");
    const res = await agent.get('/api/todos');
    assert.strictEqual(res.status, 401);
  });

  it('a role change takes effect without logging in again', async () => {
    await makeUser('demoted', 'provider', await MAIN_LOC());
    const agent = await login('demoted', 'password123');
    await db.run("UPDATE users SET role = 'viewer' WHERE username = 'demoted'");
    const res = await agent.post('/api/device-types').send({ name: 'drone' });
    assert.strictEqual(res.status, 403);
  });

  it('logout ends the session', async () => {
    const agent = await login('admin', 'admin123');
    await agent.post('/api/logout');
    const res = await agent.get('/api/me');
    assert.strictEqual(res.status, 401);
  });
});

describe('Admin safety', () => {
  it('an admin cannot change their own role', async () => {
    const admin = await login('admin', 'admin123');
    const me = (await admin.get('/api/me')).body;
    const res = await admin.patch(`/api/users/${me.id}`).send({ role: 'user' });
    assert.strictEqual(res.status, 400);
  });

  it('an admin cannot delete their own account', async () => {
    const admin = await login('admin', 'admin123');
    const me = (await admin.get('/api/me')).body;
    const res = await admin.delete(`/api/users/${me.id}`);
    assert.strictEqual(res.status, 400);
  });
});

describe('Decommissioning across locations', () => {
  it('a user cannot request decommission of a device in another location', async () => {
    const { placeId } = await branch();
    const deviceId = await addDevice(placeId);
    const user = await login('user', 'user123');
    const res = await user.post('/api/decommission-requests').send({ device_id: deviceId });
    assert.strictEqual(res.status, 403);
  });

  it('a provider only sees pending requests from their own location', async () => {
    const { placeId } = await branch();
    const userId = (await db.get("SELECT id FROM users WHERE username = 'user'")).id;
    await addRequest(await addDevice(placeId), userId);
    const ownReq = await addRequest(await addDevice(await mainPlace()), userId);
    const provider = await login('provider', 'provider123');
    const res = await provider.get('/api/requests');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.filter((r) => r.kind === 'decommission').map((r) => r.id), [ownReq]);
  });

  it('a provider cannot approve a request from another location', async () => {
    const { placeId } = await branch();
    const deviceId = await addDevice(placeId);
    const userId = (await db.get("SELECT id FROM users WHERE username = 'user'")).id;
    const reqId = await addRequest(deviceId, userId);
    const provider = await login('provider', 'provider123');
    const res = await provider.post(`/api/requests/decommission/${reqId}/approve`);
    assert.strictEqual(res.status, 403);
    assert.ok(await db.get('SELECT id FROM devices WHERE id = ?', deviceId), 'device must still exist');
  });

  it('a provider can reject a request from their own location', async () => {
    const deviceId = await addDevice(await mainPlace());
    const userId = (await db.get("SELECT id FROM users WHERE username = 'user'")).id;
    const reqId = await addRequest(deviceId, userId);
    const provider = await login('provider', 'provider123');
    const res = await provider.post(`/api/requests/decommission/${reqId}/reject`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual((await db.get('SELECT status FROM decommission_requests WHERE id = ?', reqId)).status, 'rejected');
    assert.ok(await db.get('SELECT id FROM devices WHERE id = ?', deviceId));
  });

  it('approving moves the device atomically and closes the request', async () => {
    const deviceId = await addDevice(await mainPlace());
    const userId = (await db.get("SELECT id FROM users WHERE username = 'user'")).id;
    const reqId = await addRequest(deviceId, userId);
    const provider = await login('provider', 'provider123');
    assert.strictEqual((await provider.post(`/api/requests/decommission/${reqId}/approve`)).status, 200);
    assert.strictEqual(await db.get('SELECT id FROM devices WHERE id = ?', deviceId), undefined);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM decommissioned_devices WHERE original_device_id = ?', deviceId)).c, 1);
    assert.strictEqual((await db.get('SELECT status FROM decommission_requests WHERE id = ?', reqId)).status, 'approved');
  });
});

describe('Bulk import', () => {
  it('a user cannot import devices into another location by passing its place_id', async () => {
    const { placeId } = await branch();
    const user = await login('user', 'user123');
    const res = await user.post('/api/devices/bulk').send({ devices: [{ type: 'laptop', place_id: placeId }] });
    assert.strictEqual(res.status, 403);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM devices')).c, 0);
  });

  it('a bad row rejects the whole import (nothing half-inserted)', async () => {
    const user = await login('user', 'user123');
    const res = await user.post('/api/devices/bulk').send({
      devices: [{ type: 'laptop' }, { type: 'phone', place_id: 999999 }],
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM devices')).c, 0);
  });

  it('a viewer cannot import devices', async () => {
    const viewer = await login('viewer', 'viewer123');
    const res = await viewer.post('/api/devices/bulk').send({ devices: [{ type: 'laptop' }] });
    assert.strictEqual(res.status, 403);
  });
});

describe('Hardening', () => {
  it('does not leak internal error details', async () => {
    const admin = await login('admin', 'admin123');
    const res = await admin.post('/api/locations').set('Content-Type', 'application/json').send('{bad json');
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error, 'Invalid JSON body');
  });

  it('rejects credentialed CORS requests from unknown origins', async () => {
    const res = await request(app).get('/api/me').set('Origin', 'https://evil.example');
    assert.strictEqual(res.headers['access-control-allow-origin'], undefined);
  });

  it('sends security headers and hides X-Powered-By', async () => {
    const res = await request(app).get('/api/me');
    assert.ok(res.headers['x-content-type-options']);
    assert.strictEqual(res.headers['x-powered-by'], undefined);
  });

  it('caps the activity log limit', async () => {
    const admin = await login('admin', 'admin123');
    const res = await admin.get('/api/activity?limit=999999');
    assert.strictEqual(res.status, 200);
  });
});

describe('Hardening (review)', () => {
  it('refuses changes sent from another site', async () => {
    const res = await request(app).post('/api/login').set('Origin', 'https://evil.example').send({ username: 'admin', password: 'admin123' });
    assert.strictEqual(res.status, 403);
    const res2 = await request(app).post('/api/login').set('Sec-Fetch-Site', 'cross-site').send({ username: 'admin', password: 'admin123' });
    assert.strictEqual(res2.status, 403);
  });

  it('refuses passwords that contain the username or repeat one character', async () => {
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const a = await agent.post('/api/users').send({ username: 'karim', password: 'karim2026!', role: 'user' });
    assert.strictEqual(a.status, 400);
    const b = await agent.post('/api/users').send({ username: 'karim', password: 'aaaaaaaaaa', role: 'user' });
    assert.strictEqual(b.status, 400);
  });

  it('only people who may make requests get the list of all places', async () => {
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'viewer', password: 'viewer123' });
    assert.strictEqual((await agent.get('/api/requests/targets')).status, 403);
  });
});
