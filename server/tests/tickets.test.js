/**
 * Helpdesk / ticketing: who sees and changes what, SLA, conversation and internal notes, attachments,
 * approvals, merging, rating, notifications, teams, knowledge base, recurring maintenance,
 * background jobs, e-mail to ticket and the move of old requests into tickets.
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';
process.env.INBOUND_EMAIL_TOKEN = 'test-inbound-token-123';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const request = require('supertest');
const app = require('../app');
const db = require('../db');
const config = require('../config');
const { hashPassword } = require('../db');
const jobs = require('../lib/ticketJobs');

after(() => fs.rmSync(config.uploadsDir, { recursive: true, force: true }));

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
let mainLoc;
let branchLoc;
let mainPlace;

async function makeUser(username, role, locationId, email = null) {
  const existing = await db.get('SELECT id FROM users WHERE username = ?', username);
  if (existing) return existing.id;
  return db.insert('INSERT INTO users (username, password_hash, role, location_id, email) VALUES (?, ?, ?, ?, ?)',
    username, hashPassword('password123'), role, locationId, email);
}

async function as(username, password = 'password123') {
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ username, password });
  assert.strictEqual(res.status, 200, `login ${username}`);
  return agent;
}

before(async () => {
  mainLoc = (await db.get("SELECT id FROM locations WHERE name = 'Main Office'")).id;
  mainPlace = (await db.get('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1', mainLoc)).id;
  branchLoc = await db.insert("INSERT INTO locations (name) VALUES ('Ticket Branch')");
  await db.insert("INSERT INTO places (location_id, name) VALUES (?, 'Branch room')", branchLoc);
  await makeUser('tk_user', 'user', mainLoc, 'tk_user@example.com');
  await makeUser('tk_user2', 'user', mainLoc);
  await makeUser('tk_branch_user', 'user', branchLoc);
  await makeUser('tk_viewer', 'viewer', mainLoc);
  await makeUser('tk_viewer_branch', 'viewer', branchLoc);
  await makeUser('tk_tech', 'provider', mainLoc, 'tk_tech@example.com');
  await makeUser('tk_admin', 'admin', null);
});

const ids = async (username) => (await db.get('SELECT id FROM users WHERE username = ?', username)).id;

describe('Opening tickets', () => {
  it('a user opens a ticket for their own location with SLA targets', async () => {
    const u = await as('tk_user');
    const res = await u.post('/api/tickets').send({ title: 'Printer jammed', description: 'Room 3', category: 'printer', priority: 'high' });
    assert.strictEqual(res.status, 201);
    assert.match(res.body.number, /^TK-\d{5}$/);
    assert.strictEqual(res.body.location_id, mainLoc);
    assert.strictEqual(res.body.status, 'new');
    assert.strictEqual(res.body.source, 'portal');
    assert.ok(res.body.due_response_at && res.body.due_resolve_at);
    const hours = (new Date(res.body.due_resolve_at) - new Date(res.body.created_at)) / 36e5;
    assert.ok(Math.abs(hours - 8) < 0.01, 'high priority = 8 hours to resolve');
  });

  it('a user cannot open tickets for another location, assign them, or open problems/changes', async () => {
    const u = await as('tk_user');
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', location_id: branchLoc })).status, 403);
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', assignee_id: await ids('tk_tech') })).status, 403);
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', type: 'change' })).status, 403);
  });

  it('a viewer cannot open tickets', async () => {
    const v = await as('tk_viewer');
    assert.strictEqual((await v.post('/api/tickets').send({ title: 'x' })).status, 403);
  });

  it('validates fields', async () => {
    const u = await as('tk_user');
    assert.strictEqual((await u.post('/api/tickets').send({ title: '' })).status, 400);
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', priority: 'huge' })).status, 400);
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', category: 'nope' })).status, 400);
  });

  it('staff open tickets for someone; assigning makes it "open" and notifies the technician', async () => {
    const admin = await as('tk_admin');
    const res = await admin.post('/api/tickets').send({
      title: 'Install VPN', requester_id: await ids('tk_user2'), assignee_id: await ids('tk_tech'), location_id: mainLoc, type: 'service_request',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'open');
    assert.strictEqual(res.body.source, 'staff');
    const n = await db.get("SELECT * FROM notifications WHERE user_id = ? AND ticket_id = ? AND kind = 'assigned'", await ids('tk_tech'), res.body.id);
    assert.ok(n, 'assignee notified');
  });

  it('only support staff can be assigned', async () => {
    const admin = await as('tk_admin');
    const res = await admin.post('/api/tickets').send({ title: 'x', location_id: mainLoc, assignee_id: await ids('tk_user') });
    assert.strictEqual(res.status, 400);
  });

  it('a ticket on a device takes the device location and shows on the map', async () => {
    const devId = await db.insert("INSERT INTO devices (type, status, place_id, map_x, map_y) VALUES ('pc', 'active', ?, 0.5, 0.5)", mainPlace);
    const u = await as('tk_user');
    const res = await u.post('/api/tickets').send({ title: 'PC will not boot', device_id: devId });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.device_id, devId);
    const admin = await as('tk_admin');
    const list = await admin.get(`/api/tickets?device_id=${devId}`);
    assert.strictEqual(list.body.length, 1);
    // A device elsewhere cannot be used by a user of this location.
    const branchPlace = (await db.get('SELECT id FROM places WHERE location_id = ?', branchLoc)).id;
    const other = await db.insert("INSERT INTO devices (type, status, place_id) VALUES ('pc', 'active', ?)", branchPlace);
    assert.strictEqual((await u.post('/api/tickets').send({ title: 'x', device_id: other })).status, 403);
    // Deleting the device keeps the ticket.
    await db.run('DELETE FROM devices WHERE id = ?', devId);
    assert.strictEqual((await db.get('SELECT device_id FROM tickets WHERE id = ?', res.body.id)).device_id, null);
  });
});

describe('Who sees what', () => {
  let ticketId;
  before(async () => {
    const u = await as('tk_user');
    ticketId = (await u.post('/api/tickets').send({ title: 'Visibility check' })).body.id;
  });

  it('the requester, staff and viewers of the location see it; other users do not', async () => {
    assert.strictEqual((await (await as('tk_user')).get(`/api/tickets/${ticketId}`)).status, 200);
    assert.strictEqual((await (await as('tk_tech')).get(`/api/tickets/${ticketId}`)).status, 200);
    assert.strictEqual((await (await as('tk_viewer')).get(`/api/tickets/${ticketId}`)).status, 200);
    assert.strictEqual((await (await as('tk_user2')).get(`/api/tickets/${ticketId}`)).status, 404);
    assert.strictEqual((await (await as('tk_branch_user')).get(`/api/tickets/${ticketId}`)).status, 404);
    assert.strictEqual((await (await as('tk_viewer_branch')).get(`/api/tickets/${ticketId}`)).status, 404);
    const list = await (await as('tk_user2')).get('/api/tickets');
    assert.ok(!list.body.some((t) => t.id === ticketId));
  });

  it('a watcher sees it too', async () => {
    const tech = await as('tk_tech');
    assert.strictEqual((await tech.post(`/api/tickets/${ticketId}/watchers`).send({ user_id: await ids('tk_user2') })).status, 201);
    const u2 = await as('tk_user2');
    assert.strictEqual((await u2.get(`/api/tickets/${ticketId}`)).status, 200);
    assert.ok((await u2.get('/api/tickets?queue=watching')).body.some((t) => t.id === ticketId));
    // Users may only add themselves.
    assert.strictEqual((await u2.post(`/api/tickets/${ticketId}/watchers`).send({ user_id: await ids('tk_branch_user') })).status, 403);
  });

  it('only staff edit fields; viewers and requesters cannot', async () => {
    assert.strictEqual((await (await as('tk_user')).patch(`/api/tickets/${ticketId}`).send({ priority: 'urgent' })).status, 403);
    assert.strictEqual((await (await as('tk_viewer')).patch(`/api/tickets/${ticketId}`).send({ priority: 'urgent' })).status, 403);
    const res = await (await as('tk_tech')).patch(`/api/tickets/${ticketId}`).send({ priority: 'urgent', category: 'network' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.priority, 'urgent');
    const hours = (new Date(res.body.due_resolve_at) - new Date(res.body.created_at)) / 36e5;
    assert.ok(Math.abs(hours - 4) < 0.01, 'SLA follows the new priority');
    const events = await db.all('SELECT field FROM ticket_events WHERE ticket_id = ?', ticketId);
    assert.ok(events.some((e) => e.field === 'priority') && events.some((e) => e.field === 'category'));
  });

  it('search by ticket number and filters', async () => {
    const tech = await as('tk_tech');
    const byNumber = await tech.get(`/api/tickets?q=TK-${String(ticketId).padStart(5, '0')}`);
    assert.ok(byNumber.body.some((t) => t.id === ticketId));
    const byPriority = await tech.get('/api/tickets?priority=urgent');
    assert.ok(byPriority.body.every((t) => t.priority === 'urgent'));
    assert.strictEqual((await tech.get('/api/tickets?status=bogus')).status, 400);
  });
});

describe('Conversation, internal notes and attachments', () => {
  let ticketId;
  before(async () => {
    ticketId = (await (await as('tk_user')).post('/api/tickets').send({ title: 'Screen flickers' })).body.id;
  });

  it('a staff reply counts as the first response; internal notes stay hidden from the requester', async () => {
    const tech = await as('tk_tech');
    assert.strictEqual((await tech.post(`/api/tickets/${ticketId}/comments`).send({ body: 'Internal: cable?', internal: true })).status, 201);
    assert.strictEqual((await db.get('SELECT first_response_at FROM tickets WHERE id = ?', ticketId)).first_response_at, null);
    assert.strictEqual((await tech.post(`/api/tickets/${ticketId}/comments`).send({ body: 'Coming over' })).status, 201);
    assert.ok((await db.get('SELECT first_response_at FROM tickets WHERE id = ?', ticketId)).first_response_at);

    const mine = await (await as('tk_user')).get(`/api/tickets/${ticketId}`);
    assert.deepStrictEqual(mine.body.comments.map((c) => c.body), ['Coming over']);
    assert.strictEqual(mine.body.can.internal, false);
    const staffView = await tech.get(`/api/tickets/${ticketId}`);
    assert.strictEqual(staffView.body.comments.length, 2);
    // The requester got a notification for the reply, not for the internal note.
    const kinds = (await db.all('SELECT kind FROM notifications WHERE user_id = ? AND ticket_id = ?', await ids('tk_user'), ticketId)).map((n) => n.kind);
    assert.ok(kinds.includes('comment') && !kinds.includes('note'));
  });

  it('users cannot write internal notes; viewers cannot reply', async () => {
    assert.strictEqual((await (await as('tk_user')).post(`/api/tickets/${ticketId}/comments`).send({ body: 'x', internal: true })).status, 403);
    assert.strictEqual((await (await as('tk_viewer')).post(`/api/tickets/${ticketId}/comments`).send({ body: 'x' })).status, 403);
    assert.strictEqual((await (await as('tk_user')).post(`/api/tickets/${ticketId}/comments`).send({ body: '' })).status, 400);
  });

  it('attachments: images show inline, other files download, internal ones are hidden', async () => {
    const u = await as('tk_user');
    const up = await u.post(`/api/tickets/${ticketId}/comments`).field('body', 'Photo').attach('files', PNG, 'photo.png')
      .attach('files', Buffer.from('<script>alert(1)</script>'), { filename: 'page.html', contentType: 'text/html' });
    assert.strictEqual(up.status, 201);
    const detail = await u.get(`/api/tickets/${ticketId}`);
    const atts = detail.body.comments.find((c) => c.body === 'Photo').attachments;
    assert.strictEqual(atts.length, 2);
    const img = await u.get(`/api/tickets/${ticketId}/attachments/${atts[0].id}`);
    assert.strictEqual(img.status, 200);
    assert.match(img.headers['content-type'], /image\/png/);
    assert.match(img.headers['content-disposition'], /^inline/);
    const html = await u.get(`/api/tickets/${ticketId}/attachments/${atts[1].id}`);
    assert.match(html.headers['content-type'], /application\/octet-stream/);
    assert.match(html.headers['content-disposition'], /^attachment/);
    assert.strictEqual(html.headers['x-content-type-options'], 'nosniff');

    const tech = await as('tk_tech');
    await tech.post(`/api/tickets/${ticketId}/comments`).field('body', 'log').field('internal', 'true').attach('files', Buffer.from('secret'), 'log.txt');
    const internalAtt = await db.get('SELECT id FROM ticket_attachments WHERE ticket_id = ? AND internal', ticketId);
    assert.strictEqual((await u.get(`/api/tickets/${ticketId}/attachments/${internalAtt.id}`)).status, 404);
    assert.strictEqual((await tech.get(`/api/tickets/${ticketId}/attachments/${internalAtt.id}`)).status, 200);
    // Another user cannot download the requester's files.
    assert.strictEqual((await (await as('tk_branch_user')).get(`/api/tickets/${ticketId}/attachments/${atts[0].id}`)).status, 404);
  });

  it('rejects files over 10 MB', async () => {
    const big = Buffer.alloc(config.maxAttachmentBytes + 1);
    const res = await (await as('tk_user')).post(`/api/tickets/${ticketId}/comments`).field('body', 'big').attach('files', big, 'big.bin');
    assert.strictEqual(res.status, 400);
  });
});

describe('Status, SLA pause, resolve, close, reopen, rate', () => {
  let ticketId;
  before(async () => {
    ticketId = (await (await as('tk_user')).post('/api/tickets').send({ title: 'Need new mouse', priority: 'low' })).body.id;
  });

  it('pending stops the SLA clock and a requester reply restarts it', async () => {
    const tech = await as('tk_tech');
    await tech.patch(`/api/tickets/${ticketId}`).send({ status: 'pending' });
    await db.run("UPDATE tickets SET paused_at = now() - interval '2 hours' WHERE id = ?", ticketId);
    const before1 = await db.get('SELECT due_resolve_at FROM tickets WHERE id = ?', ticketId);
    assert.strictEqual((await (await as('tk_user')).post(`/api/tickets/${ticketId}/comments`).send({ body: 'Here is the info' })).status, 201);
    const t = await db.get('SELECT status, paused_at, paused_seconds, due_resolve_at FROM tickets WHERE id = ?', ticketId);
    assert.strictEqual(t.status, 'open');
    assert.strictEqual(t.paused_at, null);
    assert.ok(t.paused_seconds >= 7200);
    assert.ok(new Date(t.due_resolve_at) - new Date(before1.due_resolve_at) >= 7200 * 1000 - 1000, 'due date moved by the pause');
  });

  it('resolving needs a resolution; the requester confirms (closes), rates, and can reopen', async () => {
    const tech = await as('tk_tech');
    assert.strictEqual((await tech.patch(`/api/tickets/${ticketId}`).send({ status: 'resolved' })).status, 400);
    const res = await tech.patch(`/api/tickets/${ticketId}`).send({ status: 'resolved', resolution: 'Replaced the mouse' });
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.resolved_at);

    const u = await as('tk_user');
    assert.strictEqual((await u.post(`/api/tickets/${ticketId}/rate`).send({ rating: 9 })).status, 400);
    assert.strictEqual((await (await as('tk_user2')).post(`/api/tickets/${ticketId}/rate`).send({ rating: 5 })).status, 404);
    const rated = await u.post(`/api/tickets/${ticketId}/rate`).send({ rating: 5, comment: 'Fast' });
    assert.strictEqual(rated.body.rating, 5);
    const closed = await u.post(`/api/tickets/${ticketId}/close`);
    assert.strictEqual(closed.body.status, 'closed');
    const reopened = await u.post(`/api/tickets/${ticketId}/reopen`).send({ reason: 'Broke again' });
    assert.strictEqual(reopened.body.status, 'open');
    assert.strictEqual(reopened.body.rating, null);
    assert.strictEqual(reopened.body.resolved_at, null);
  });

  it('a user cannot reopen a ticket closed long ago', async () => {
    await db.run("UPDATE tickets SET status = 'closed', closed_at = now() - interval '60 days', resolved_at = now() - interval '60 days' WHERE id = ?", ticketId);
    assert.strictEqual((await (await as('tk_user')).post(`/api/tickets/${ticketId}/reopen`)).status, 400);
    assert.strictEqual((await (await as('tk_tech')).post(`/api/tickets/${ticketId}/reopen`)).status, 200);
  });
});

describe('Changes need approval', () => {
  it('a change waits for an admin; only admins approve', async () => {
    const tech = await as('tk_tech');
    const res = await tech.post('/api/tickets').send({ title: 'Replace core switch', type: 'change', location_id: mainLoc });
    assert.strictEqual(res.body.approval_status, 'pending');
    const id = res.body.id;
    assert.strictEqual((await tech.patch(`/api/tickets/${id}`).send({ status: 'in_progress' })).status, 400);
    assert.strictEqual((await tech.post(`/api/tickets/${id}/approval`).send({ decision: 'approved' })).status, 403);
    assert.ok((await tech.get('/api/tickets?queue=pending_approval')).body.some((t) => t.id === id));
    const admin = await as('tk_admin');
    const ok = await admin.post(`/api/tickets/${id}/approval`).send({ decision: 'approved', comment: 'Saturday night' });
    assert.strictEqual(ok.body.approval_status, 'approved');
    assert.strictEqual((await tech.patch(`/api/tickets/${id}`).send({ status: 'in_progress' })).status, 200);
  });
});

describe('Problems, linking and merging', () => {
  it('links incidents to a problem and merges duplicates', async () => {
    const tech = await as('tk_tech');
    const problem = (await tech.post('/api/tickets').send({ title: 'Wi-Fi drops on floor 2', type: 'problem', location_id: mainLoc })).body;
    const u = await as('tk_user');
    const a = (await u.post('/api/tickets').send({ title: 'No Wi-Fi' })).body;
    const b = (await (await as('tk_user2')).post('/api/tickets').send({ title: 'Wi-Fi again' })).body;
    assert.strictEqual((await tech.patch(`/api/tickets/${a.id}`).send({ parent_id: a.id })).status, 400);
    assert.strictEqual((await tech.patch(`/api/tickets/${a.id}`).send({ parent_id: b.id })).status, 400, 'parent must be a problem or change');
    assert.strictEqual((await tech.patch(`/api/tickets/${a.id}`).send({ parent_id: problem.id })).status, 200);
    const p = await tech.get(`/api/tickets/${problem.id}`);
    assert.ok(p.body.children.some((c) => c.id === a.id));

    const merged = await tech.post(`/api/tickets/${b.id}/merge`).send({ into_id: a.id });
    assert.strictEqual(merged.status, 200);
    assert.strictEqual(merged.body.status, 'closed');
    assert.strictEqual(merged.body.merged_into_id, a.id);
    // The other requester now follows the surviving ticket and can see it.
    assert.strictEqual((await (await as('tk_user2')).get(`/api/tickets/${a.id}`)).status, 200);
    assert.strictEqual((await tech.post(`/api/tickets/${b.id}/comments`).send({ body: 'x' })).status, 400);
    assert.strictEqual((await u.post(`/api/tickets/${a.id}/merge`).send({ into_id: problem.id })).status, 403);
  });
});

describe('Queues, counts and reports', () => {
  it('gives queue counts for staff and users', async () => {
    const staff = await (await as('tk_tech')).get('/api/tickets/counts');
    ['open', 'mine', 'unassigned', 'overdue', 'pending_approval'].forEach((k) => assert.strictEqual(typeof staff.body[k], 'number'));
    const user = await (await as('tk_user')).get('/api/tickets/counts');
    assert.deepStrictEqual(Object.keys(user.body).sort(), ['open', 'requested', 'watching']);
  });

  it('overdue tickets show up in the overdue queue', async () => {
    const id = (await (await as('tk_user')).post('/api/tickets').send({ title: 'Late one' })).body.id;
    await db.run("UPDATE tickets SET due_response_at = now() - interval '1 minute' WHERE id = ?", id);
    const list = await (await as('tk_tech')).get('/api/tickets?queue=overdue');
    assert.ok(list.body.find((t) => t.id === id)?.is_overdue);
  });

  it('reports are for staff and add up', async () => {
    assert.strictEqual((await (await as('tk_user')).get('/api/tickets/reports')).status, 403);
    const r = await (await as('tk_admin')).get('/api/tickets/reports?days=30');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.totals.created >= r.body.totals.resolved);
    assert.strictEqual(r.body.byStatus.reduce((s, x) => s + x.count, 0), r.body.totals.created);
    assert.ok(Array.isArray(r.body.perDay) && r.body.perDay.length === 30);
    assert.ok(r.body.totals.csat_avg === null || r.body.totals.csat_avg >= 1);
  });

  it('marks notifications as read', async () => {
    const tech = await as('tk_tech');
    const n = await tech.get('/api/helpdesk/notifications');
    assert.ok(n.body.unread > 0);
    await tech.post('/api/helpdesk/notifications/read').send({ all: true });
    assert.strictEqual((await tech.get('/api/helpdesk/notifications')).body.unread, 0);
  });
});

describe('Teams, SLA settings, canned replies', () => {
  it('a team for the location picks up new tickets and is notified', async () => {
    const admin = await as('tk_admin');
    const team = await admin.post('/api/helpdesk/teams').send({ name: 'Branch IT', location_id: branchLoc, member_ids: [await ids('tk_tech')] });
    assert.strictEqual(team.status, 201);
    assert.strictEqual((await admin.post('/api/helpdesk/teams').send({ name: 'Bad', member_ids: [await ids('tk_user')] })).status, 400);
    assert.strictEqual((await (await as('tk_tech')).post('/api/helpdesk/teams').send({ name: 'x' })).status, 403);
    const t = await (await as('tk_branch_user')).post('/api/tickets').send({ title: 'Branch PC slow' });
    assert.strictEqual(t.body.team_id, team.body.id);
    assert.ok(await db.get("SELECT 1 AS x FROM notifications WHERE user_id = ? AND ticket_id = ? AND kind = 'new_ticket'", await ids('tk_tech'), t.body.id));
  });

  it('admins change SLA targets and open tickets follow', async () => {
    const admin = await as('tk_admin');
    const bad = await admin.put('/api/helpdesk/sla').send([{ priority: 'low', response_minutes: 100, resolve_minutes: 50 }]);
    assert.strictEqual(bad.status, 400);
    const res = await admin.put('/api/helpdesk/sla').send([{ priority: 'low', response_minutes: 60, resolve_minutes: 600 }]);
    assert.strictEqual(res.status, 200);
    const t = await db.get("SELECT created_at, due_resolve_at, paused_seconds FROM tickets WHERE priority = 'low' AND status = 'new' ORDER BY id DESC LIMIT 1");
    if (t) assert.ok(Math.abs((new Date(t.due_resolve_at) - new Date(t.created_at)) / 6e4 - 600 - t.paused_seconds / 60) < 0.1);
    assert.strictEqual((await (await as('tk_tech')).put('/api/helpdesk/sla').send([])).status, 403);
  });

  it('canned replies are for staff', async () => {
    const tech = await as('tk_tech');
    const c = await tech.post('/api/helpdesk/canned').send({ title: 'Restart', body: 'Please restart your PC and tell us.' });
    assert.strictEqual(c.status, 201);
    assert.ok((await tech.get('/api/helpdesk/canned')).body.some((x) => x.id === c.body.id));
    assert.strictEqual((await (await as('tk_user')).get('/api/helpdesk/canned')).status, 403);
  });
});

describe('Knowledge base', () => {
  it('users read and search published articles only; staff write', async () => {
    const tech = await as('tk_tech');
    const pub = await tech.post('/api/helpdesk/kb').send({ title: 'Fix a paper jam', body: 'Open the tray and pull the paper gently.', category: 'printer' });
    const draft = await tech.post('/api/helpdesk/kb').send({ title: 'Draft printer note', body: 'printer internal', published: false });
    assert.strictEqual(pub.status, 201);
    const u = await as('tk_user');
    const found = await u.get('/api/helpdesk/kb?q=printer jam');
    assert.ok(found.body.some((a) => a.id === pub.body.id));
    assert.ok(!found.body.some((a) => a.id === draft.body.id));
    assert.strictEqual((await u.get(`/api/helpdesk/kb/${draft.body.id}`)).status, 404);
    assert.strictEqual((await u.get(`/api/helpdesk/kb/${pub.body.id}`)).body.title, 'Fix a paper jam');
    assert.strictEqual((await u.post('/api/helpdesk/kb').send({ title: 'x', body: 'y' })).status, 403);
    // Arabic search works too.
    await tech.post('/api/helpdesk/kb').send({ title: 'إعادة تشغيل الراوتر', body: 'افصل الكهرباء ثلاثين ثانية' });
    assert.ok((await u.get(`/api/helpdesk/kb?q=${encodeURIComponent('الراوتر')}`)).body.length >= 1);
  });
});

describe('Background jobs', () => {
  it('recurring maintenance opens a ticket when due and schedules the next one', async () => {
    const tech = await as('tk_tech');
    const r = await tech.post('/api/helpdesk/recurring').send({
      title: 'Clean server room filters', location_id: mainLoc, interval_days: 30, next_run_at: new Date(Date.now() - 1000).toISOString(),
    });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(await jobs.runRecurring(), 1);
    const t = await db.get('SELECT * FROM tickets WHERE recurring_id = ?', r.body.id);
    assert.strictEqual(t.source, 'recurring');
    assert.strictEqual(t.category, 'maintenance');
    const next = (await db.get('SELECT next_run_at FROM recurring_tickets WHERE id = ?', r.body.id)).next_run_at;
    assert.ok(new Date(next) > new Date(Date.now() + 29 * 864e5));
    assert.strictEqual(await jobs.runRecurring(), 0, 'not created twice');
  });

  it('warns once about an SLA breach and closes old resolved tickets', async () => {
    const id = (await (await as('tk_user')).post('/api/tickets').send({ title: 'Breach me' })).body.id;
    await db.run("UPDATE tickets SET due_response_at = now() - interval '1 minute' WHERE id = ?", id);
    assert.ok(await jobs.notifyBreaches() >= 1);
    assert.ok(await db.get("SELECT 1 AS x FROM notifications WHERE ticket_id = ? AND kind = 'overdue'", id));
    const again = await db.get('SELECT COUNT(*) AS c FROM notifications WHERE ticket_id = ? AND kind = ?', id, 'overdue');
    await jobs.notifyBreaches();
    assert.strictEqual((await db.get('SELECT COUNT(*) AS c FROM notifications WHERE ticket_id = ? AND kind = ?', id, 'overdue')).c, again.c);

    await db.run("UPDATE tickets SET status = 'resolved', resolution = 'ok', resolved_at = now() - interval '8 days' WHERE id = ?", id);
    assert.ok(await jobs.autoClose() >= 1);
    assert.strictEqual((await db.get('SELECT status FROM tickets WHERE id = ?', id)).status, 'closed');
  });
});

describe('E-mail to ticket', () => {
  it('needs the secret token and a known sender', async () => {
    const send = (body, token = 'test-inbound-token-123') => request(app).post('/api/tickets/inbound-email').set('x-inbound-token', token).send(body);
    assert.strictEqual((await send({ from: 'tk_user@example.com', subject: 'x', text: 'y' }, 'wrong-token-wrong-tok')).status, 403);
    assert.strictEqual((await send({ from: 'stranger@example.com', subject: 'Help', text: 'y' })).status, 202);
    const created = await send({ from: 'Some One <TK_USER@example.com>', subject: 'Outlook crashes', text: 'Since this morning' });
    assert.strictEqual(created.status, 201);
    const t = await db.get('SELECT * FROM tickets WHERE id = ?', created.body.ticket_id);
    assert.strictEqual(t.source, 'email');
    assert.strictEqual(t.requester_id, await ids('tk_user'));
    const reply = await send({ from: 'tk_user@example.com', subject: `Re: [TK-${String(t.id).padStart(5, '0')}] Outlook crashes`, text: 'Still broken' });
    assert.strictEqual(reply.status, 201);
    assert.ok(await db.get("SELECT 1 AS x FROM ticket_comments WHERE ticket_id = ? AND body = 'Still broken'", t.id));
  });
});

describe('Admin delete and user e-mail', () => {
  it('only admins delete tickets', async () => {
    const id = (await (await as('tk_user')).post('/api/tickets').send({ title: 'Delete me' })).body.id;
    assert.strictEqual((await (await as('tk_tech')).delete(`/api/tickets/${id}`)).status, 403);
    assert.strictEqual((await (await as('tk_admin')).delete(`/api/tickets/${id}`)).status, 204);
    assert.strictEqual(await db.get('SELECT id FROM tickets WHERE id = ?', id), undefined);
  });

  it('admins set unique, valid e-mail addresses', async () => {
    const admin = await as('tk_admin');
    const uid = await ids('tk_user2');
    assert.strictEqual((await admin.patch(`/api/users/${uid}`).send({ email: 'not-an-email' })).status, 400);
    assert.strictEqual((await admin.patch(`/api/users/${uid}`).send({ email: 'TK_USER@example.com' })).status, 400);
    const ok = await admin.patch(`/api/users/${uid}`).send({ email: 'User2@Example.com' });
    assert.strictEqual(ok.body.email, 'user2@example.com');
  });
});

describe('Moving old requests into tickets', () => {
  it('turns request tasks into tickets with matching status', async () => {
    const { connect } = require('../lib/database');
    const fresh = await connect({ databaseUrl: null, pgliteDir: null });
    // Apply only the first migration, add old-style requests, then run the rest.
    await fresh.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const src = fs.readFileSync(require.resolve('../db'), 'utf8');
    assert.ok(src.includes("name: 'tickets'"));
    await db.runMigrations(fresh, 1);
    const lid = await fresh.insert("INSERT INTO locations (name) VALUES ('L')");
    const uid = await fresh.insert("INSERT INTO users (username, password_hash, role, location_id) VALUES ('u', 'x', 'user', ?)", lid);
    await fresh.run("INSERT INTO todos (text, status, type, location_id, created_by) VALUES ('Fix printer', 'task', 'request', ?, ?)", lid, uid);
    await fresh.run("INSERT INTO todos (text, status, type, location_id, created_by, completed_at) VALUES ('Old', 'done', 'request', ?, ?, now())", lid, uid);
    await fresh.run("INSERT INTO todos (text, status, type, location_id, created_by) VALUES ('My task', 'task', 'user', ?, ?)", lid, uid);
    await db.runMigrations(fresh);
    const tickets = await fresh.all('SELECT title, status, requester_id, location_id FROM tickets ORDER BY id');
    assert.deepStrictEqual(tickets.map((t) => [t.title, t.status]), [['Fix printer', 'new'], ['Old', 'resolved']]);
    assert.ok(tickets.every((t) => t.requester_id === uid && t.location_id === lid));
    assert.deepStrictEqual((await fresh.all('SELECT text FROM todos')).map((r) => r.text), ['My task']);
    await fresh.close();
  });
});
