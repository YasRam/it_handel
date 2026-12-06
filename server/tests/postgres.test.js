/**
 * Postgres layer: transactions, foreign-key clean-up (replaces the old SQLite triggers),
 * the database session store and image storage.
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';

const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const config = require('../config');
const { toPg } = require('../lib/database');
const DbSessionStore = require('../lib/sessionStore');
const storage = require('../lib/storage');

after(() => fs.rmSync(config.uploadsDir, { recursive: true, force: true }));

const promisify = (fn) => new Promise((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))));
const mainPlace = async () => (await db.get(
  "SELECT p.id FROM places p JOIN locations l ON p.location_id = l.id WHERE l.name = 'Main Office' ORDER BY p.id LIMIT 1"
)).id;

describe('SQL placeholders', () => {
  it('turns ? into $n but leaves ? inside quoted text alone', () => {
    assert.strictEqual(toPg("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?"), "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2");
  });
});

describe('Local database folder', () => {
  it('starts in a folder whose parents do not exist yet (fresh install)', async () => {
    const os = require('os');
    const path = require('path');
    const { connect } = require('../lib/database');
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pglite-fresh-'));
    const dir = path.join(base, 'server', 'data', 'pglite');
    const local = await connect({ databaseUrl: null, pgliteDir: dir });
    assert.strictEqual((await local.get('SELECT 1 AS ok')).ok, 1);
    await local.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe('Transactions', () => {
  it('rolls everything back when one step fails', async () => {
    await assert.rejects(db.tx(async () => {
      await db.run("INSERT INTO locations (name) VALUES ('Rollback test')");
      throw new Error('boom');
    }));
    assert.strictEqual(await db.get("SELECT id FROM locations WHERE name = 'Rollback test'"), undefined);
  });

  it('returns counts as numbers, not strings', async () => {
    const { c } = await db.get('SELECT COUNT(*) AS c FROM device_types');
    assert.strictEqual(typeof c, 'number');
  });
});

describe('Foreign keys', () => {
  it('deleting a device removes its specs, links and frees its components', async () => {
    const placeId = await mainPlace();
    const lid = (await db.get('SELECT location_id FROM places WHERE id = ?', placeId)).location_id;
    const pc = await db.insert("INSERT INTO devices (type, status, place_id) VALUES ('pc', 'active', ?)", placeId);
    const printer = await db.insert("INSERT INTO devices (type, status, place_id) VALUES ('printer', 'active', ?)", placeId);
    await db.run("INSERT INTO device_specs (device_id, key, value) VALUES (?, 'CPU', 'i5')", pc);
    await db.run('INSERT INTO device_links (child_id, parent_id) VALUES (?, ?)', printer, pc);
    const ram = await db.insert("INSERT INTO components (location_id, name, device_id) VALUES (?, 'RAM', ?)", lid, pc);

    await db.run('DELETE FROM devices WHERE id = ?', pc);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM device_specs WHERE device_id = ?', pc)).c, 0);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM device_links WHERE parent_id = ?', pc)).c, 0);
    assert.strictEqual((await db.get('SELECT device_id FROM components WHERE id = ?', ram)).device_id, null);
    await db.run('DELETE FROM devices WHERE id = ?', printer);
    await db.run('DELETE FROM components WHERE id = ?', ram);
  });

  it('deleting a user keeps their activity history', async () => {
    const uid = await db.insert("INSERT INTO users (username, password_hash, role) VALUES ('fk_user', 'x', 'user')");
    const aid = await db.insert("INSERT INTO activity_log (user_id, action, entity_type) VALUES (?, 'create', 'todo')", uid);
    await db.run('DELETE FROM users WHERE id = ?', uid);
    const row = await db.get('SELECT user_id FROM activity_log WHERE id = ?', aid);
    assert.ok(row, 'activity row kept');
    assert.strictEqual(row.user_id, null);
  });
});

describe('Login', () => {
  it('returns the logged-in user in the response', async () => {
    const res = await request(app).post('/api/login').send({ username: 'admin', password: 'admin123' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.username, 'admin');
    assert.strictEqual(res.body.user.role, 'admin');
  });

  it('filters activity by number of days', async () => {
    const agent = request.agent(app);
    await agent.post('/api/login').send({ username: 'admin', password: 'admin123' });
    const res = await agent.get('/api/activity?since=7');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });
});

describe('Session store', () => {
  const store = new DbSessionStore(db, { cleanupMs: 60 * 60 * 1000 });

  it('saves, reads and deletes a session', async () => {
    const sess = { cookie: { expires: new Date(Date.now() + 60000).toISOString() }, userId: 7 };
    await promisify((cb) => store.set('sid-1', sess, cb));
    assert.strictEqual((await promisify((cb) => store.get('sid-1', cb))).userId, 7);
    await promisify((cb) => store.destroy('sid-1', cb));
    assert.strictEqual(await promisify((cb) => store.get('sid-1', cb)), null);
  });

  it('ignores and clears expired sessions', async () => {
    await promisify((cb) => store.set('sid-old', { cookie: { expires: new Date(Date.now() - 1000).toISOString() } }, cb));
    assert.strictEqual(await promisify((cb) => store.get('sid-old', cb)), null);
    await store.clearExpired();
    assert.strictEqual(await db.get("SELECT sid FROM sessions WHERE sid = 'sid-old'"), undefined);
  });
});

describe('Image storage (disk in tests)', () => {
  it('stores, reads and removes files by name only', async () => {
    assert.strictEqual(storage.kind, 'disk');
    await storage.put('../../escape.png', Buffer.from('abc'), 'image/png');
    assert.ok(fs.existsSync(`${config.uploadsDir}/escape.png`), 'path parts are stripped');
    assert.strictEqual((await storage.get('escape.png')).toString(), 'abc');
    await storage.remove('escape.png');
    assert.strictEqual(await storage.get('escape.png'), null);
  });
});
