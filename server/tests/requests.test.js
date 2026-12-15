/**
 * Requests that need approval: purchase, upgrade, transfer, and decommissioning listed together.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');

async function login(username, password) {
  const agent = request.agent(app);
  assert.strictEqual((await agent.post('/api/login').send({ username, password })).status, 200);
  return agent;
}
let n = 0;

async function setup() {
  n += 1;
  const a = await login('admin', 'admin123');
  const loc = (await a.post('/api/locations').send({ name: `Req loc ${n}` })).body.id;
  const place = (await a.post('/api/places').send({ location_id: loc, name: 'Floor 1' })).body.id;
  const place2 = (await a.post('/api/places').send({ location_id: loc, name: 'Floor 2' })).body.id;
  const roles = (await a.get('/api/roles')).body.roles;
  const roleId = (name) => roles.find((r) => r.name === name).id;
  const mk = async (name, role) => {
    const username = `${name}${n}`;
    const res = await a.post('/api/users').send({ username, password: 'Start-pass1', role: 'user', access: [{ location_id: loc, role_id: roleId(role) }] });
    await db.run('UPDATE users SET must_change_password = FALSE WHERE id = ?', res.body.id);
    return { id: res.body.id, agent: await login(username, 'Start-pass1') };
  };
  const staff = await mk('staff', 'user');
  const boss = await mk('boss', 'provider');
  const device = (await a.post('/api/devices').send({ type: 'pc', place_id: place })).body.id;
  return { a, loc, place, place2, staff, boss, device };
}

describe('Requests', () => {
  it('staff ask to buy something; an approver approves and a follow-up task appears', async () => {
    const { loc, staff, boss } = await setup();
    const res = await staff.agent.post('/api/requests').send({ kind: 'purchase', location_id: loc, title: 'Toner HP 85A', quantity: 4, estimated_cost: 1200 });
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));

    const mine = (await staff.agent.get('/api/requests')).body;
    assert.strictEqual(mine.length, 1);
    assert.strictEqual(mine[0].can_decide, false);
    assert.strictEqual((await staff.agent.post(`/api/requests/purchase/${res.body.id}/approve`)).status, 403);

    const pending = (await boss.agent.get('/api/requests')).body;
    assert.ok(pending.find((r) => r.id === res.body.id).can_decide);
    const bell = (await boss.agent.get('/api/helpdesk/notifications')).body;
    assert.ok(bell.items.some((x) => x.kind === 'request_new'));

    assert.strictEqual((await boss.agent.post(`/api/requests/purchase/${res.body.id}/approve`).send({ note: 'ok' })).status, 200);
    const done = (await staff.agent.get('/api/requests?status=all')).body.find((r) => r.id === res.body.id);
    assert.strictEqual(done.status, 'approved');
    assert.strictEqual(done.decision_note, 'ok');
    assert.ok(await db.get("SELECT id FROM todos WHERE location_id = ? AND text LIKE '%Toner HP 85A%'", loc));
    const told = (await staff.agent.get('/api/helpdesk/notifications')).body;
    assert.ok(told.items.some((x) => x.kind === 'request_approved'));
  });

  it('a transfer moves the device only after approval', async () => {
    const { staff, boss, device, place2 } = await setup();
    const res = await staff.agent.post('/api/requests').send({ kind: 'transfer', device_id: device, target_place_id: place2, details: 'Moving office' });
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));
    assert.notStrictEqual((await db.get('SELECT place_id FROM devices WHERE id = ?', device)).place_id, place2);
    assert.strictEqual((await staff.agent.post('/api/requests').send({ kind: 'transfer', device_id: device, target_place_id: place2 })).status, 400);
    await boss.agent.post(`/api/requests/transfer/${res.body.id}/approve`);
    assert.strictEqual((await db.get('SELECT place_id FROM devices WHERE id = ?', device)).place_id, place2);
  });

  it('rejecting, cancelling, and decommission requests in the same list', async () => {
    const { staff, boss, device } = await setup();
    const up = (await staff.agent.post('/api/requests').send({ kind: 'upgrade', device_id: device, title: 'RAM to 16 GB' })).body;
    await boss.agent.post(`/api/requests/upgrade/${up.id}/reject`).send({ note: 'Next year' });
    const up2 = (await staff.agent.post('/api/requests').send({ kind: 'upgrade', device_id: device, title: 'SSD' })).body;
    assert.strictEqual((await boss.agent.post(`/api/requests/upgrade/${up2.id}/cancel`)).status, 403);
    assert.strictEqual((await staff.agent.post(`/api/requests/upgrade/${up2.id}/cancel`)).status, 200);

    const dec = await staff.agent.post('/api/decommission-requests').send({ device_id: device, technical_condition: 'Dead', reason_for_decommissioning: 'Broken board' });
    assert.strictEqual(dec.status, 201, JSON.stringify(dec.body));
    const list = (await boss.agent.get('/api/requests')).body;
    const d = list.find((r) => r.kind === 'decommission');
    assert.ok(d && d.can_decide);
    assert.strictEqual((await boss.agent.post(`/api/requests/decommission/${d.id}/approve`)).status, 200);
    assert.strictEqual(await db.get('SELECT id FROM devices WHERE id = ?', device), undefined);
  });

  it('people without the request permission cannot ask', async () => {
    const { a, loc } = await setup();
    const roles = (await a.get('/api/roles')).body.roles;
    const viewer = roles.find((r) => r.name === 'viewer').id;
    const res = await a.post('/api/users').send({ username: `look${n}`, password: 'Start-pass1', role: 'user', access: [{ location_id: loc, role_id: viewer }] });
    await db.run('UPDATE users SET must_change_password = FALSE WHERE id = ?', res.body.id);
    const v = await login(`look${n}`, 'Start-pass1');
    assert.strictEqual((await v.post('/api/requests').send({ kind: 'purchase', location_id: loc, title: 'x' })).status, 403);
  });
});
