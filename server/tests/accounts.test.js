/**
 * Account management: forced password change, self-service change, password reset tokens,
 * disabling accounts, lockout after failed logins, profile fields and last login.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const { createResetToken } = require('../lib/accounts');

async function loginAgent(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  return { agent, res };
}

let counter = 0;
async function newUser(admin, extra = {}) {
  counter += 1;
  const username = `acct${counter}`;
  const res = await admin.post('/api/users').send({ username, password: 'Start-pass1', role: 'user', ...extra });
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function adminAgent() {
  const { agent, res } = await loginAgent('admin', 'admin123');
  assert.strictEqual(res.status, 200);
  return agent;
}

describe('Accounts', () => {
  it('new user must change the password before using the API', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin, { full_name: 'Sara Ali', phone: '0100', department: 'IT' });
    assert.strictEqual(u.must_change_password, true);
    assert.strictEqual(u.full_name, 'Sara Ali');
    assert.strictEqual(u.department, 'IT');

    const { agent, res } = await loginAgent(u.username, 'Start-pass1');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.must_change_password, true);
    assert.strictEqual((await agent.get('/api/todos')).status, 403);
    assert.strictEqual((await agent.get('/api/me')).status, 200);

    const wrong = await agent.post('/api/change-password').send({ current_password: 'nope-nope', new_password: 'Mine-pass22' });
    assert.strictEqual(wrong.status, 400);
    const same = await agent.post('/api/change-password').send({ current_password: 'Start-pass1', new_password: 'Start-pass1' });
    assert.strictEqual(same.status, 400);
    const ok = await agent.post('/api/change-password').send({ current_password: 'Start-pass1', new_password: 'Mine-pass22' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.user.must_change_password, false);
    assert.strictEqual((await agent.get('/api/todos')).status, 200);

    const list = (await admin.get('/api/users')).body.find((x) => x.id === u.id);
    assert.ok(list.last_login_at, 'last login is recorded');
  });

  it('changing the password signs out other sessions', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin);
    const first = (await loginAgent(u.username, 'Start-pass1')).agent;
    await first.post('/api/change-password').send({ current_password: 'Start-pass1', new_password: 'Mine-pass22' });
    const second = (await loginAgent(u.username, 'Mine-pass22')).agent;
    assert.strictEqual((await second.get('/api/me')).status, 200);
    await first.post('/api/change-password').send({ current_password: 'Mine-pass22', new_password: 'Mine-pass33' });
    assert.strictEqual((await first.get('/api/me')).status, 200);
    assert.strictEqual((await second.get('/api/me')).status, 401);
  });

  it('admin reset forces a new password and ends the user sessions', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin);
    const { agent } = await loginAgent(u.username, 'Start-pass1');
    await agent.post('/api/change-password').send({ current_password: 'Start-pass1', new_password: 'Mine-pass22' });
    const res = await admin.patch(`/api/users/${u.id}`).send({ password: 'Reset-pass1' });
    assert.strictEqual(res.body.must_change_password, true);
    assert.strictEqual((await agent.get('/api/me')).status, 401);
  });

  it('disabled account cannot log in and is signed out', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin);
    const { agent } = await loginAgent(u.username, 'Start-pass1');
    const res = await admin.patch(`/api/users/${u.id}`).send({ active: false });
    assert.strictEqual(res.body.active, false);
    assert.strictEqual((await agent.get('/api/me')).status, 401);
    assert.strictEqual((await loginAgent(u.username, 'Start-pass1')).res.status, 403);
    await admin.patch(`/api/users/${u.id}`).send({ active: true });
    assert.strictEqual((await loginAgent(u.username, 'Start-pass1')).res.status, 200);
  });

  it('admin cannot disable own account', async () => {
    const admin = await adminAgent();
    const me = (await admin.get('/api/me')).body;
    assert.strictEqual((await admin.patch(`/api/users/${me.id}`).send({ active: false })).status, 400);
  });

  it('locks the account after repeated wrong passwords; admin can unlock', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin);
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      assert.strictEqual((await loginAgent(u.username, 'wrong-pass')).res.status, 401);
    }
    assert.strictEqual((await loginAgent(u.username, 'Start-pass1')).res.status, 423);
    const listed = (await admin.get('/api/users')).body.find((x) => x.id === u.id);
    assert.strictEqual(listed.locked, true);
    await admin.patch(`/api/users/${u.id}`).send({ unlock: true });
    assert.strictEqual((await loginAgent(u.username, 'Start-pass1')).res.status, 200);
  });

  it('forgot password answers the same for unknown accounts', async () => {
    const res = await request(app).post('/api/forgot-password').send({ identifier: 'nobody-here' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.ok, true);
  });

  it('reset token sets a new password once', async () => {
    const admin = await adminAgent();
    const u = await newUser(admin);
    const token = await createResetToken(u.id);
    assert.strictEqual((await request(app).post('/api/reset-password').send({ token: 'bad', password: 'New-pass123' })).status, 400);
    assert.strictEqual((await request(app).post('/api/reset-password').send({ token, password: 'short' })).status, 400);
    assert.strictEqual((await request(app).post('/api/reset-password').send({ token, password: 'New-pass123' })).status, 200);
    assert.strictEqual((await request(app).post('/api/reset-password').send({ token, password: 'New-pass456' })).status, 400);
    const { res } = await loginAgent(u.username, 'New-pass123');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.must_change_password, false);
    const stored = await db.get('SELECT COUNT(*) AS c FROM password_resets WHERE token_hash = ?', token);
    assert.strictEqual(stored.c, 0, 'only the hash of the token is stored');
  });
});
