/**
 * API Integration Tests
 * Tests the full request/response cycle with Express + SQLite.
 * Run with: cd server && npm test
 * NODE_ENV=test uses an in-memory database (no persisted data).
 */
process.env.NODE_ENV = 'test';
// This suite exercises the API as an admin without logging in on every request.
process.env.TEST_AUTO_LOGIN = '1';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');

async function clearTodos() {
  await db.run('DELETE FROM todos');
}

async function clearDevices() {
  await db.run('DELETE FROM devices');
}

async function clearDeviceTypes() {
  await db.run('DELETE FROM device_types');
}

beforeEach(async () => {
  await clearTodos();
});

describe('GET /api/todos', () => {
  it('returns empty array when no todos exist', async () => {
    const res = await request(app).get('/api/todos');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, []);
  });

  it('returns all todos after creating them', async () => {
    await db.run('INSERT INTO todos (text, status) VALUES (?, ?)', 'Buy milk', 'task');
    await db.run('INSERT INTO todos (text, status) VALUES (?, ?)', 'Walk dog', 'in_progress');

    const res = await request(app).get('/api/todos');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.length, 2);
    assert.strictEqual(res.body[0].text, 'Buy milk');
    assert.strictEqual(res.body[0].status, 'task');
    assert.strictEqual(res.body[1].text, 'Walk dog');
    assert.strictEqual(res.body[1].status, 'in_progress');
  });
});

describe('POST /api/todos', () => {
  it('creates a new todo with status "task"', async () => {
    const res = await request(app)
      .post('/api/todos')
      .send({ text: 'Learn testing' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 201);
    assert.ok(res.body.id);
    assert.strictEqual(res.body.text, 'Learn testing');
    assert.strictEqual(res.body.status, 'task');
  });

  it('trims whitespace from text', async () => {
    const res = await request(app)
      .post('/api/todos')
      .send({ text: '  Trimmed task  ' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.text, 'Trimmed task');
  });

  it('returns 400 when text is empty', async () => {
    const res = await request(app)
      .post('/api/todos')
      .send({ text: '   ' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 400);
    assert.ok(res.body.error);
  });

  it('returns 400 when text is missing', async () => {
    const res = await request(app)
      .post('/api/todos')
      .send({})
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 400);
  });
});

describe('PATCH /api/todos/:id', () => {
  it('updates todo status to in_progress', async () => {
    const insert = await db.insert('INSERT INTO todos (text, status) VALUES (?, ?)', 'Task 1', 'task');
    const id = insert;

    const res = await request(app)
      .patch(`/api/todos/${id}`)
      .send({ status: 'in_progress' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'in_progress');
    assert.strictEqual(res.body.text, 'Task 1');
  });

  it('updates todo status to done', async () => {
    const insert = await db.insert('INSERT INTO todos (text, status) VALUES (?, ?)', 'Task 2', 'in_progress');
    const id = insert;

    const res = await request(app)
      .patch(`/api/todos/${id}`)
      .send({ status: 'done' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'done');
  });

  it('returns 400 for invalid status', async () => {
    const insert = await db.insert('INSERT INTO todos (text, status) VALUES (?, ?)', 'Task', 'task');
    const id = insert;

    const res = await request(app)
      .patch(`/api/todos/${id}`)
      .send({ status: 'invalid' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 400);
  });

  it('returns 404 when todo does not exist', async () => {
    const res = await request(app)
      .patch('/api/todos/99999')
      .send({ status: 'done' })
      .set('Content-Type', 'application/json');

    assert.strictEqual(res.status, 404);
  });
});

describe('DELETE /api/todos/:id', () => {
  it('deletes an existing todo', async () => {
    const insert = await db.insert('INSERT INTO todos (text, status) VALUES (?, ?)', 'To delete', 'task');
    const id = insert;

    const res = await request(app).delete(`/api/todos/${id}`);
    assert.strictEqual(res.status, 204);

    const todo = await db.get('SELECT * FROM todos WHERE id = ?', id);
    assert.strictEqual(todo, undefined);
  });

  it('returns 404 when todo does not exist', async () => {
    const res = await request(app).delete('/api/todos/99999');
    assert.strictEqual(res.status, 404);
  });
});

// ============ DEVICE TYPES ============
describe('Device Types API', () => {
  beforeEach(async () => {
    await clearDeviceTypes();
    await clearDevices();
  });

  describe('GET /api/device-types', () => {
    it('returns empty array when no types exist', async () => {
      const res = await request(app).get('/api/device-types');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.length, 0);
    });

    it('returns all device types', async () => {
      await db.run('INSERT INTO device_types (name) VALUES (?)', 'laptop');
      await db.run('INSERT INTO device_types (name) VALUES (?)', 'phone');

      const res = await request(app).get('/api/device-types');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.length, 2);
      assert.ok(res.body.some((t) => t.name === 'laptop'));
      assert.ok(res.body.some((t) => t.name === 'phone'));
    });
  });

  describe('POST /api/device-types', () => {
    it('creates a new device type', async () => {
      const res = await request(app)
        .post('/api/device-types')
        .send({ name: 'laptop' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.ok(res.body.id);
      assert.strictEqual(res.body.name, 'laptop');
    });

    it('normalizes name to lowercase', async () => {
      const res = await request(app)
        .post('/api/device-types')
        .send({ name: 'LAPTOP' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.name, 'laptop');
    });

    it('returns 400 when name is empty', async () => {
      const res = await request(app)
        .post('/api/device-types')
        .send({ name: '   ' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
      assert.ok(res.body.error);
    });

    it('returns 400 when device type already exists', async () => {
      await db.run('INSERT INTO device_types (name) VALUES (?)', 'laptop');

      const res = await request(app)
        .post('/api/device-types')
        .send({ name: 'laptop' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
      assert.ok(res.body.error);
    });
  });

  describe('PUT /api/device-types/:id', () => {
    it('updates an existing device type', async () => {
      const insert = await db.insert('INSERT INTO device_types (name) VALUES (?)', 'laptop');
      const id = insert;

      const res = await request(app)
        .put(`/api/device-types/${id}`)
        .send({ name: 'laptop-pro' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.name, 'laptop-pro');
    });

    it('returns 404 when type does not exist', async () => {
      const res = await request(app)
        .put('/api/device-types/99999')
        .send({ name: 'test' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 404);
    });

    it('returns 400 when name is empty', async () => {
      const insert = await db.insert('INSERT INTO device_types (name) VALUES (?)', 'laptop');
      const id = insert;

      const res = await request(app)
        .put(`/api/device-types/${id}`)
        .send({ name: '   ' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
    });

    it('returns 400 when name duplicates another type', async () => {
      await db.run('INSERT INTO device_types (name) VALUES (?)', 'laptop');
      const insert = await db.insert('INSERT INTO device_types (name) VALUES (?)', 'phone');
      const id = insert;

      const res = await request(app)
        .put(`/api/device-types/${id}`)
        .send({ name: 'laptop' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
    });
  });

  describe('DELETE /api/device-types/:id', () => {
    it('deletes an existing device type', async () => {
      const insert = await db.insert('INSERT INTO device_types (name) VALUES (?)', 'laptop');
      const id = insert;

      const res = await request(app).delete(`/api/device-types/${id}`);
      assert.strictEqual(res.status, 204);

      const type = await db.get('SELECT * FROM device_types WHERE id = ?', id);
      assert.strictEqual(type, undefined);
    });

    it('returns 404 when type does not exist', async () => {
      const res = await request(app).delete('/api/device-types/99999');
      assert.strictEqual(res.status, 404);
    });
  });
});

// ============ DEVICES ============
describe('Devices API', () => {
  beforeEach(async () => {
    await clearDeviceTypes();
    await clearDevices();
    await db.run('INSERT INTO device_types (name) VALUES (?)', 'laptop');
    await db.run('INSERT INTO device_types (name) VALUES (?)', 'phone');
  });

  describe('GET /api/devices', () => {
    it('returns empty array when no devices exist', async () => {
      const res = await request(app).get('/api/devices');
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(res.body, []);
    });

    it('returns all devices', async () => {
      await db.run(`
        INSERT INTO devices (type, model, serial_number, "user", status, location, purchase_date, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, 'laptop', 'MacBook', 'SN001', 'Alice', 'active', 'Office', '2024-01-15', 'Notes');

      const res = await request(app).get('/api/devices');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.length, 1);
      assert.strictEqual(res.body[0].type, 'laptop');
      assert.strictEqual(res.body[0].model, 'MacBook');
      assert.strictEqual(res.body[0].status, 'active');
    });
  });

  describe('POST /api/devices', () => {
    it('creates a new device with required type', async () => {
      const res = await request(app)
        .post('/api/devices')
        .send({
          type: 'laptop',
          model: 'MacBook Pro',
          serial_number: 'SN123',
          user: 'Bob',
          status: 'active',
          location: 'Desk 5',
          purchase_date: '2024-01-01',
          notes: 'Company laptop',
        })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.ok(res.body.id);
      assert.strictEqual(res.body.type, 'laptop');
      assert.strictEqual(res.body.model, 'MacBook Pro');
      assert.strictEqual(res.body.status, 'active');
    });

    it('defaults status to active when missing', async () => {
      const res = await request(app)
        .post('/api/devices')
        .send({ type: 'phone' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'active');
    });

    it('returns 400 when type is empty', async () => {
      const res = await request(app)
        .post('/api/devices')
        .send({ type: '   ' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
    });
  });

  describe('PUT /api/devices/:id', () => {
    it('updates an existing device', async () => {
      const insert = await db.insert(`
        INSERT INTO devices (type, model, status) VALUES (?, ?, ?)
      `, 'laptop', 'MacBook', 'active');
      const id = insert;

      const res = await request(app)
        .put(`/api/devices/${id}`)
        .send({
          type: 'laptop',
          model: 'MacBook Pro 14',
          serial_number: 'SN001',
          user: 'Alice',
          status: 'maintenance',
          location: 'Repair',
          purchase_date: '',
          notes: '',
        })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.model, 'MacBook Pro 14');
      assert.strictEqual(res.body.status, 'maintenance');
    });

    it('returns 404 when device does not exist', async () => {
      const res = await request(app)
        .put('/api/devices/99999')
        .send({ type: 'laptop', model: 'X' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 404);
    });
  });

  describe('DELETE /api/devices/:id', () => {
    it('deletes an existing device', async () => {
      const insert = await db.insert('INSERT INTO devices (type, status) VALUES (?, ?)', 'laptop', 'active');
      const id = insert;

      const res = await request(app).delete(`/api/devices/${id}`);
      assert.strictEqual(res.status, 204);

      const device = await db.get('SELECT * FROM devices WHERE id = ?', id);
      assert.strictEqual(device, undefined);
    });

    it('returns 404 when device does not exist', async () => {
      const res = await request(app).delete('/api/devices/99999');
      assert.strictEqual(res.status, 404);
    });
  });

  describe('PATCH /api/devices/:id/decommission', () => {
    it('decommissions a device', async () => {
      const insert = await db.insert('INSERT INTO devices (type, status) VALUES (?, ?)', 'laptop', 'active');
      const id = insert;

      const res = await request(app)
        .patch(`/api/devices/${id}/decommission`)
        .send({
          technical_condition: 'Obsolete',
          reason_for_decommissioning: 'End of life',
          decommissioning_date: '2025-02-26',
        })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'decommissioned');
      assert.strictEqual(res.body.technical_condition, 'Obsolete');
      assert.strictEqual(res.body.reason_for_decommissioning, 'End of life');
      assert.strictEqual(res.body.decommissioning_date, '2025-02-26');
    });

    it('returns 404 when device does not exist', async () => {
      const res = await request(app)
        .patch('/api/devices/99999/decommission')
        .send({ technical_condition: 'X', reason_for_decommissioning: 'Y', decommissioning_date: '2025-01-01' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 404);
    });
  });

  describe('POST /api/devices/bulk', () => {
    it('bulk imports devices', async () => {
      const res = await request(app)
        .post('/api/devices/bulk')
        .send({
          devices: [
            { type: 'laptop', model: 'A', serial_number: 'S1' },
            { type: 'phone', model: 'B', status: 'maintenance' },
          ],
        })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.created, 2);
      assert.strictEqual(res.body.devices.length, 2);
      assert.strictEqual(res.body.devices[0].type, 'laptop');
      assert.strictEqual(res.body.devices[1].type, 'phone');
    });

    it('returns 400 when devices is empty array', async () => {
      const res = await request(app)
        .post('/api/devices/bulk')
        .send({ devices: [] })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 400);
    });

    it('skips devices without type', async () => {
      const res = await request(app)
        .post('/api/devices/bulk')
        .send({
          devices: [
            { type: '', model: 'X' },
            { type: 'laptop', model: 'Y' },
          ],
        })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.created, 1);
    });
  });
});

// ============ USERS ============
describe('Users API', () => {
  describe('PATCH /api/users/:id - role assignment', () => {
    it('edits a user and assigns provider role correctly', async () => {
      const user = await db.get('SELECT id, username, role FROM users WHERE username = ?', 'user');
      assert.ok(user, 'Test user should exist (seeded by db)');
      assert.strictEqual(user.role, 'user', 'User should start with role user');

      const res = await request(app)
        .patch(`/api/users/${user.id}`)
        .send({ role: 'provider' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.role, 'provider', 'API response should return updated role');

      const updated = await db.get('SELECT role FROM users WHERE id = ?', user.id);
      assert.strictEqual(updated.role, 'provider', 'Role should be stored correctly in DB');
    });

    it('edits a user and assigns viewer role correctly', async () => {
      const user = await db.get('SELECT id, username, role FROM users WHERE username = ?', 'provider');
      assert.ok(user, 'Provider user should exist from seed');

      const res = await request(app)
        .patch(`/api/users/${user.id}`)
        .send({ role: 'viewer' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.role, 'viewer');

      const updated = await db.get('SELECT role FROM users WHERE id = ?', user.id);
      assert.strictEqual(updated.role, 'viewer', 'Role should be stored correctly in DB');
    });

    it('edits user role from viewer back to user and stores correctly', async () => {
      const viewerUser = await db.get('SELECT id, role FROM users WHERE username = ?', 'viewer');
      assert.ok(viewerUser, 'Viewer user should exist from seed');
      assert.strictEqual(viewerUser.role, 'viewer');

      const res = await request(app)
        .patch(`/api/users/${viewerUser.id}`)
        .send({ role: 'user' })
        .set('Content-Type', 'application/json');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.role, 'user');

      const updated = await db.get('SELECT role FROM users WHERE id = ?', viewerUser.id);
      assert.strictEqual(updated.role, 'user', 'Role should be stored correctly in DB');
    });
  });
});
