/**
 * Role-Based Integration Tests
 *
 * Validates 403 responses for unauthorized access, correct DB changes,
 * location-based filtering, and role-specific API permissions.
 *
 * Run with: cd server && npm test (or node --test tests/roles.test.js)
 *
 * Test credentials (from db seed): admin/admin123, provider/provider123,
 * user/user123, viewer/viewer123. All non-admin have location_id = Main Office.
 */
process.env.NODE_ENV = 'test';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const { hashPassword } = require('../db');

// ============ TEST HELPERS (factories / auth) ============

const CREDENTIALS = {
  admin: { username: 'admin', password: 'admin123' },
  provider: { username: 'provider', password: 'provider123' },
  user: { username: 'user', password: 'user123' },
  viewer: { username: 'viewer', password: 'viewer123' },
};

/** Returns an authenticated supertest agent for the given role */
async function loginAs(role) {
  const creds = CREDENTIALS[role];
  const agent = request.agent(app);
  const res = await agent
    .post('/api/login')
    .send(creds)
    .set('Content-Type', 'application/json');
  assert.strictEqual(res.status, 200, `Login as ${role} should succeed`);
  return agent;
}

/** Creates a second location for cross-location tests */
function createSecondLocation() {
  const existing = db.prepare('SELECT id FROM locations WHERE name = ?').get('Branch Office');
  if (existing) return existing.id;
  db.prepare('INSERT INTO locations (name) VALUES (?)').run('Branch Office');
  const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Branch Office');
  db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)').run(loc.id, 'Room B');
  return loc.id;
}

/** Creates a user in a different location for cross-location tests */
function createUserInLocation(username, role, locationId) {
  const pw = hashPassword('test123');
  try {
    db.prepare(
      'INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)'
    ).run(username, pw, role, locationId);
  } catch {
    // User may already exist
  }
  return db.prepare('SELECT id, username, role, location_id FROM users WHERE username = ?').get(username);
}

/** Cleans test data while preserving seed users, locations, places */
function resetTestData() {
  db.prepare('DELETE FROM activity_log').run();
  db.prepare('DELETE FROM decommission_requests').run();
  db.prepare('DELETE FROM decommissioned_devices').run();
  db.prepare('DELETE FROM devices').run();
  db.prepare('DELETE FROM todos').run();
}

// ============ ADMIN ROLE TESTS ============
describe('Admin Role', () => {
  beforeEach(resetTestData);

  it('can create, edit, and view all tasks', async () => {
    const agent = await loginAs('admin');

    // Create task
    const createRes = await agent
      .post('/api/todos')
      .send({ text: 'Admin task', location_id: 1, type: 'user' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(createRes.status, 201);
    assert.ok(createRes.body.id);
    assert.strictEqual(createRes.body.text, 'Admin task');

    // Edit (update status)
    const patchRes = await agent
      .patch(`/api/todos/${createRes.body.id}`)
      .send({ status: 'done' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(patchRes.status, 200);
    assert.strictEqual(patchRes.body.status, 'done');

    // View all
    const getRes = await agent.get('/api/todos');
    assert.strictEqual(getRes.status, 200);
    assert.ok(getRes.body.some((t) => t.id === createRes.body.id));
  });

  it('can add devices', async () => {
    const agent = await loginAs('admin');
    const res = await agent
      .post('/api/devices')
      .send({ type: 'laptop', model: 'AdminDevice', serial_number: 'ADM001' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.type, 'laptop');
    assert.strictEqual(res.body.model, 'AdminDevice');
  });

  it('can add device types (POST/PUT/DELETE)', async () => {
    const agent = await loginAs('admin');

    const createRes = await agent
      .post('/api/device-types')
      .send({ name: 'admin-type' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(createRes.status, 201);
    assert.strictEqual(createRes.body.name, 'admin-type');

    const updateRes = await agent
      .put(`/api/device-types/${createRes.body.id}`)
      .send({ name: 'admin-type-updated' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(updateRes.status, 200);

    const deleteRes = await agent.delete(`/api/device-types/${createRes.body.id}`);
    assert.strictEqual(deleteRes.status, 204);
  });

  it('can approve decommission requests', async () => {
    const agent = await loginAs('admin');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(loc.id);
    const devIns = db.prepare(
      'INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)'
    ).run('laptop', 'active', place?.id || null);
    const deviceId = devIns.lastInsertRowid;

    const user = db.prepare('SELECT id FROM users WHERE username = ?').get('user');
    db.prepare(`
      INSERT INTO decommission_requests (device_id, requested_by, technical_condition, reason_for_decommissioning, status)
      VALUES (?, ?, ?, ?, ?)
    `).run(deviceId, user.id, 'Worn', 'Obsolete', 'pending');
    const reqId = db.prepare('SELECT id FROM decommission_requests WHERE device_id = ?').get(deviceId).id;

    const res = await agent.post(`/api/decommission-requests/${reqId}/approve`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.request.status, 'approved');

    const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
    assert.strictEqual(dev, undefined, 'Device should be moved to decommissioned');
  });

  it('can view all devices', async () => {
    const agent = await loginAs('admin');
    const res = await agent.get('/api/devices');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });

  it('can view activity log (system logs)', async () => {
    const agent = await loginAs('admin');
    const res = await agent.get('/api/activity');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });

  it('has full access to all locations', async () => {
    const agent = await loginAs('admin');
    createSecondLocation();
    const res = await agent.get('/api/places');
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.length >= 1, 'Admin should see places from all locations');
  });
});

// ============ PROVIDER ROLE TESTS ============
describe('Provider Role', () => {
  beforeEach(resetTestData);

  it('can create tasks assigned to himself', async () => {
    const agent = await loginAs('provider');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const res = await agent
      .post('/api/todos')
      .send({ text: 'Provider self task', location_id: loc.id, type: 'user' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.text, 'Provider self task');
    assert.strictEqual(res.body.type, 'user');

    const todo = db.prepare('SELECT created_by FROM todos WHERE id = ?').get(res.body.id);
    const provider = db.prepare('SELECT id FROM users WHERE username = ?').get('provider');
    assert.strictEqual(todo.created_by, provider.id, 'Task should be created by provider');
  });

  it('can view requested tasks', async () => {
    const agent = await loginAs('provider');
    db.prepare(`
      INSERT INTO todos (text, status, type, location_id, created_by)
      VALUES (?, ?, ?, ?, ?)
    `).run('Request task', 'task', 'request', 1, 2);
    const res = await agent.get('/api/todos');
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.some((t) => t.type === 'request'));
  });

  it('can add devices', async () => {
    const agent = await loginAs('provider');
    const res = await agent
      .post('/api/devices')
      .send({ type: 'laptop', model: 'ProviderDevice', place_id: 1 })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.model, 'ProviderDevice');
  });

  it('can approve decommission requests', async () => {
    const agent = await loginAs('provider');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(loc.id);
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const user = db.prepare('SELECT id FROM users WHERE username = ?').get('user');
    db.prepare(`
      INSERT INTO decommission_requests (device_id, requested_by, technical_condition, reason_for_decommissioning, status)
      VALUES (?, ?, ?, ?, ?)
    `).run(devIns.lastInsertRowid, user.id, 'Worn', 'Obsolete', 'pending');
    const reqId = db.prepare('SELECT id FROM decommission_requests ORDER BY id DESC LIMIT 1').get().id;

    const res = await agent.post(`/api/decommission-requests/${reqId}/approve`);
    assert.strictEqual(res.status, 200);
  });

  it('can request decommission', async () => {
    const agent = await loginAs('provider');
    const place = db.prepare('SELECT id FROM places LIMIT 1').get();
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const res = await agent
      .post('/api/decommission-requests')
      .send({
        device_id: devIns.lastInsertRowid,
        technical_condition: 'Worn',
        reason_for_decommissioning: 'End of life',
      })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'pending');
  });

  it('can add device types', async () => {
    const agent = await loginAs('provider');
    const res = await agent
      .post('/api/device-types')
      .send({ name: 'provider-type' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.name, 'provider-type');
  });

  it('can add places (in own location)', async () => {
    const agent = await loginAs('provider');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const uniqueName = `ProviderPlace-${Date.now()}`;
    const res = await agent
      .post('/api/places')
      .send({ location_id: loc.id, name: uniqueName })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.name, uniqueName);
  });

  it('can view all decommissioned devices (own location)', async () => {
    const agent = await loginAs('provider');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    db.prepare(`
      INSERT INTO decommissioned_devices (original_device_id, location_id, type, status)
      VALUES (?, ?, ?, ?)
    `).run(999, loc.id, 'laptop', 'decommissioned');

    const res = await agent.get('/api/decommissioned-devices');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.ok(res.body.length >= 1);
  });

  it('can filter decommissioned devices via location_id', async () => {
    const agent = await loginAs('provider');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const res = await agent.get(`/api/decommissioned-devices?location_id=${loc.id}`);
    assert.strictEqual(res.status, 200);
  });

  it('can import and export data (bulk devices)', async () => {
    const agent = await loginAs('provider');
    const res = await agent
      .post('/api/devices/bulk')
      .send({
        devices: [
          { type: 'laptop', model: 'Bulk1' },
          { type: 'phone', model: 'Bulk2' },
        ],
      })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.ok(res.body.created >= 1);
  });

  it('cannot add new locations (admin only)', async () => {
    const agent = await loginAs('provider');
    const res = await agent
      .post('/api/locations')
      .send({ name: 'Provider Location' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error, 'Insufficient permissions');
  });

  it('cannot view activity log (admin only)', async () => {
    const agent = await loginAs('provider');
    const res = await agent.get('/api/activity');
    assert.strictEqual(res.status, 403);
  });
});

// ============ USER ROLE TESTS ============
describe('User Role', () => {
  beforeEach(resetTestData);

  it('can create tasks for himself', async () => {
    const agent = await loginAs('user');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const res = await agent
      .post('/api/todos')
      .send({ text: 'User task', location_id: loc.id, type: 'user' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
  });

  it('can send request tasks to provider', async () => {
    const agent = await loginAs('user');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const res = await agent
      .post('/api/todos')
      .send({ text: 'Request to provider', location_id: loc.id, type: 'request' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.type, 'request');
  });

  it('can add devices', async () => {
    const agent = await loginAs('user');
    const res = await agent
      .post('/api/devices')
      .send({ type: 'laptop', model: 'UserDevice', place_id: 1 })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
  });

  it('can request decommission', async () => {
    const agent = await loginAs('user');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(1);
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const res = await agent
      .post('/api/decommission-requests')
      .send({
        device_id: devIns.lastInsertRowid,
        technical_condition: 'Worn',
        reason_for_decommissioning: 'Obsolete',
      })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 201);
  });

  it('can only view decommissioned devices of own location', async () => {
    const agent = await loginAs('user');
    const res = await agent.get('/api/decommissioned-devices');
    assert.strictEqual(res.status, 200);
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    db.prepare(`
      INSERT INTO decommissioned_devices (original_device_id, location_id, type, status)
      VALUES (?, ?, ?, ?)
    `).run(888, loc.id, 'laptop', 'decommissioned');
    const res2 = await agent.get('/api/decommissioned-devices');
    assert.ok(Array.isArray(res2.body));
    assert.ok(res2.body.every((d) => d.location_id === loc.id || !d.location_id), 'Should only see own location');
  });

  it('cannot approve decommission (403)', async () => {
    const agent = await loginAs('user');
    db.prepare(`
      INSERT INTO decommission_requests (device_id, requested_by, technical_condition, status)
      VALUES (?, ?, ?, ?)
    `).run(1, 2, 'X', 'pending');
    const reqId = db.prepare('SELECT id FROM decommission_requests ORDER BY id DESC LIMIT 1').get().id;
    const res = await agent.post(`/api/decommission-requests/${reqId}/approve`);
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error, 'Insufficient permissions');
  });

  it('cannot add device types (403)', async () => {
    const agent = await loginAs('user');
    const res = await agent
      .post('/api/device-types')
      .send({ name: 'user-type' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot add locations (403)', async () => {
    const agent = await loginAs('user');
    const res = await agent
      .post('/api/locations')
      .send({ name: 'User Location' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });
});

// ============ VIEWER ROLE TESTS ============
describe('Viewer Role', () => {
  beforeEach(resetTestData);

  it('has read-only access - can view tasks (own location)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent.get('/api/todos');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });

  it('can view devices (own location only)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent.get('/api/devices');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });

  it('can view places (own location only)', async () => {
    const agent = await loginAs('viewer');
    const loc = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const res = await agent.get(`/api/places?location_id=${loc.id}`);
    assert.strictEqual(res.status, 200);
  });

  it('can view decommissioned devices (own location only)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent.get('/api/decommissioned-devices');
    assert.strictEqual(res.status, 200);
  });

  it('cannot create tasks (403)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent
      .post('/api/todos')
      .send({ text: 'Viewer task', location_id: 1, type: 'user' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot update tasks (403)', async () => {
    const agent = await loginAs('viewer');
    db.prepare('INSERT INTO todos (text, status, type, location_id) VALUES (?, ?, ?, ?)').run('Task', 'task', 'user', 1);
    const id = db.prepare('SELECT id FROM todos ORDER BY id DESC LIMIT 1').get().id;
    const res = await agent
      .patch(`/api/todos/${id}`)
      .send({ status: 'done' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot add devices (403), even with a valid place', async () => {
    const agent = await loginAs('viewer');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(1);
    const res = await agent
      .post('/api/devices')
      .send({ type: 'laptop', model: 'ViewerDevice', place_id: place.id })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
    const count = db.prepare("SELECT COUNT(*) AS c FROM devices WHERE model = 'ViewerDevice'").get().c;
    assert.strictEqual(count, 0);
  });

  it('cannot create places (403)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent
      .post('/api/places')
      .send({ location_id: 1, name: 'Viewer Room' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot request decommission (403)', async () => {
    const agent = await loginAs('viewer');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(1);
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const res = await agent
      .post('/api/decommission-requests')
      .send({ device_id: devIns.lastInsertRowid, technical_condition: 'X', reason_for_decommissioning: 'Y' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot add device types (403)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent
      .post('/api/device-types')
      .send({ name: 'viewer-type' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });

  it('cannot add locations (403)', async () => {
    const agent = await loginAs('viewer');
    const res = await agent
      .post('/api/locations')
      .send({ name: 'Viewer Location' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });
});

// ============ CROSS-LOCATION / URL MANIPULATION TESTS ============
describe('Cross-location access and URL manipulation', () => {
  beforeEach(() => {
    resetTestData();
    createSecondLocation();
  });

  it('user cannot access another location places via location_id param', async () => {
    const agent = await loginAs('user');
    const branchId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Branch Office').id;
    const res = await agent.get(`/api/places?location_id=${branchId}`);
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error, 'Access denied to this location');
  });

  it('viewer cannot access another location places', async () => {
    const agent = await loginAs('viewer');
    const branchId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Branch Office').id;
    const res = await agent.get(`/api/places?location_id=${branchId}`);
    assert.strictEqual(res.status, 403);
  });

  it('provider cannot access another location places', async () => {
    const agent = await loginAs('provider');
    const branchId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Branch Office').id;
    const res = await agent.get(`/api/places?location_id=${branchId}`);
    assert.strictEqual(res.status, 403);
  });

  it('user sees only own location todos', async () => {
    const agent = await loginAs('user');
    const branchId = createSecondLocation();
    db.prepare('INSERT INTO todos (text, status, type, location_id) VALUES (?, ?, ?, ?)').run('Branch task', 'task', 'user', branchId);
    const res = await agent.get('/api/todos');
    assert.strictEqual(res.status, 200);
    const branchTodo = res.body.find((t) => t.text === 'Branch task');
    assert.strictEqual(branchTodo, undefined, 'User should not see other location tasks');
  });

  it('decommission request status transitions correctly', async () => {
    const agent = await loginAs('admin');
    const place = db.prepare('SELECT id FROM places LIMIT 1').get();
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const user = db.prepare('SELECT id FROM users WHERE username = ?').get('user');

    db.prepare(`
      INSERT INTO decommission_requests (device_id, requested_by, technical_condition, status)
      VALUES (?, ?, ?, ?)
    `).run(devIns.lastInsertRowid, user.id, 'Worn', 'pending');
    const reqId = db.prepare('SELECT id FROM decommission_requests ORDER BY id DESC LIMIT 1').get().id;

    const approveRes = await agent.post(`/api/decommission-requests/${reqId}/approve`);
    assert.strictEqual(approveRes.status, 200);

    const reqAfter = db.prepare('SELECT status FROM decommission_requests WHERE id = ?').get(reqId);
    assert.strictEqual(reqAfter.status, 'approved');

    const decDev = db.prepare('SELECT * FROM decommissioned_devices ORDER BY id DESC LIMIT 1').get();
    assert.ok(decDev);
    assert.strictEqual(decDev.status, 'decommissioned');
  });
});

// ============ EDGE CASES ============
describe('Edge cases', () => {
  beforeEach(resetTestData);

  it('login with missing credentials returns 400', async () => {
    const res = await request(app)
      .post('/api/login')
      .send({})
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 400);
  });

  it('invalid login returns 401', async () => {
    const res = await request(app)
      .post('/api/login')
      .send({ username: 'admin', password: 'wrong' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 401);
  });

  it('user cannot delete devices (admin only)', async () => {
    const agent = await loginAs('user');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(1);
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const deviceId = devIns.lastInsertRowid;
    const res = await agent.delete(`/api/devices/${deviceId}`);
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error, 'Insufficient permissions');
  });

  it('provider cannot directly decommission (admin only) - must use approve flow', async () => {
    const agent = await loginAs('provider');
    const place = db.prepare('SELECT id FROM places WHERE location_id = ? LIMIT 1').get(1);
    const devIns = db.prepare('INSERT INTO devices (type, status, place_id) VALUES (?, ?, ?)').run('laptop', 'active', place?.id);
    const res = await agent
      .patch(`/api/devices/${devIns.lastInsertRowid}/decommission`)
      .send({ technical_condition: 'X', reason_for_decommissioning: 'Y' })
      .set('Content-Type', 'application/json');
    assert.strictEqual(res.status, 403);
  });
});
