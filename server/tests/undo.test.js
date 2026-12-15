/**
 * Admin undo: each action's changes are recorded together and can be reversed from the activity log.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');

async function admin() {
  const agent = request.agent(app);
  assert.strictEqual((await agent.post('/api/login').send({ username: 'admin', password: 'admin123' })).status, 200);
  return agent;
}
const place = async () => (await db.get("SELECT p.id FROM places p JOIN locations l ON l.id = p.location_id WHERE l.name = 'Main Office' ORDER BY p.id LIMIT 1")).id;
const lastActivity = async (action, entity) => db.get('SELECT * FROM activity_log WHERE action = ? AND entity_type = ? ORDER BY id DESC LIMIT 1', action, entity);

describe('Undo', () => {
  it('undoes an edit, a delete (with its details) and an add', async () => {
    const a = await admin();
    const dev = (await a.post('/api/devices').send({ type: 'pc', model: 'Old', place_id: await place() })).body;
    await db.run("INSERT INTO device_specs (device_id, key, value, position) VALUES (?, 'ram', '8 GB', 0)", dev.id);

    await a.put(`/api/devices/${dev.id}`).send({ model: 'New' });
    const edit = await lastActivity('update', 'device');
    const list = (await a.get('/api/activity')).body;
    assert.ok(list.find((x) => x.id === edit.id).can_undo);
    assert.strictEqual((await a.post(`/api/activity/${edit.id}/undo`)).status, 200);
    assert.strictEqual((await db.get('SELECT model FROM devices WHERE id = ?', dev.id)).model, 'Old');
    assert.strictEqual((await a.post(`/api/activity/${edit.id}/undo`)).status, 400, 'only once');

    await a.delete(`/api/devices/${dev.id}`);
    assert.strictEqual(await db.get('SELECT id FROM devices WHERE id = ?', dev.id), undefined);
    const del = await lastActivity('delete', 'device');
    assert.strictEqual((await a.post(`/api/activity/${del.id}/undo`)).status, 200);
    assert.ok(await db.get('SELECT id FROM devices WHERE id = ?', dev.id));
    assert.strictEqual((await db.get("SELECT value FROM device_specs WHERE device_id = ? AND key = 'ram'", dev.id)).value, '8 GB');

    const add = (await db.all("SELECT * FROM activity_log WHERE action = 'create' AND entity_type = 'device' AND entity_id = ?", dev.id))[0];
    assert.strictEqual((await a.post(`/api/activity/${add.id}/undo`)).status, 409, 'later edits touched it');
    assert.strictEqual((await a.post(`/api/activity/${add.id}/undo`).send({ force: true })).status, 200);
    assert.strictEqual(await db.get('SELECT id FROM devices WHERE id = ?', dev.id), undefined);
  });

  it('only admins can undo', async () => {
    const a = await admin();
    await a.post('/api/todos').send({ text: 'undo me' });
    const entry = await lastActivity('create', 'todo');
    const u = request.agent(app);
    await u.post('/api/login').send({ username: 'user', password: 'user123' });
    assert.strictEqual((await u.post(`/api/activity/${entry.id}/undo`)).status, 403);
  });

});
