/**
 * Browser push: public key, saving and removing a browser's subscription, message texts.
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const { message } = require('../lib/push');

describe('Push notifications', () => {
  it('gives a public key and keeps it', async () => {
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const a = (await agent.get('/api/push/key')).body.publicKey;
    const b = (await agent.get('/api/push/key')).body.publicKey;
    assert.ok(a && a.length > 40);
    assert.strictEqual(a, b);
    assert.strictEqual((await request(app).get('/api/push/key')).status, 401);
  });

  it('saves and removes a subscription', async () => {
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const subscription = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'BKey', auth: 'Auth' } };
    assert.strictEqual((await agent.post('/api/push/subscribe').send({ subscription, lang: 'en' })).status, 201);
    assert.strictEqual((await agent.post('/api/push/subscribe').send({ subscription, lang: 'ar' })).status, 201);
    const rows = await db.all('SELECT lang FROM push_subscriptions WHERE endpoint = ?', subscription.endpoint);
    assert.deepStrictEqual(rows.map((r) => r.lang), ['ar']);
    assert.strictEqual((await agent.post('/api/push/subscribe').send({ subscription: { endpoint: 'http://x' } })).status, 400);
    await agent.delete('/api/push/subscribe').send({ endpoint: subscription.endpoint });
    assert.strictEqual(await db.get('SELECT id FROM push_subscriptions WHERE endpoint = ?', subscription.endpoint), undefined);
  });

  it('writes short texts that open the right place', () => {
    const task = JSON.parse(message('task_new', { id: 3, text: 'Fix printer' }, 'en'));
    assert.strictEqual(task.body, 'New task: Fix printer');
    assert.strictEqual(task.url, '/?section=todos');
    const ticket = JSON.parse(message('comment', { number: 'TK-00012', title: 'Wifi', ticket_id: 12 }, 'ar'));
    assert.strictEqual(ticket.url, '/?ticket=12');
    assert.strictEqual(JSON.parse(message('request_new', { id: 1, title: 'Toner' }, 'ar')).url, '/?section=pending-requests');
  });
});
