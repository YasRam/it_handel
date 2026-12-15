const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { logActivity } = require('../lib/activity');
const { requireAuth, requireRole } = require('../middleware/auth');
const T = require('../lib/tickets');

/**
 * Helpdesk settings: teams, SLA targets, canned replies and recurring maintenance (support staff),
 * plus the knowledge base (everyone reads published articles) and in-app notifications.
 */
const router = express.Router();
router.use(requireAuth);
// Support staff: admins and roles that may manage tickets.
const staffOnly = (req, res, next) => (T.isStaff(req.user) ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
const adminOnly = requireRole('admin');

const idParam = (req) => {
  const id = toId(req.params.id);
  if (!id) throw notFound();
  return id;
};

// ---------- teams ----------
router.get('/teams', staffOnly, async (req, res) => {
  const teams = await db.all(`SELECT tm.id, tm.name, tm.location_id, l.name AS location_name FROM teams tm
    LEFT JOIN locations l ON tm.location_id = l.id ORDER BY tm.name`);
  const members = await db.all(`SELECT m.team_id, u.id, u.username FROM team_members m JOIN users u ON m.user_id = u.id ORDER BY u.username`);
  res.json(teams.map((t) => ({ ...t, members: members.filter((m) => m.team_id === t.id).map(({ id, username }) => ({ id, username })) })));
});

async function teamInput(body) {
  const name = cleanText(body?.name, 'Name', 100);
  if (!name) throw badRequest('Name is required');
  const locationId = optionalId(body?.location_id, 'location');
  if (locationId && !await db.get('SELECT id FROM locations WHERE id = ?', locationId)) throw badRequest('Invalid location');
  const memberIds = [...new Set((Array.isArray(body?.member_ids) ? body.member_ids : []).map(toId))];
  if (memberIds.some((m) => !m)) throw badRequest('Invalid user');
  for (const m of memberIds) {
    // eslint-disable-next-line no-await-in-loop
    const u = await db.get('SELECT role FROM users WHERE id = ?', m);
    if (!u || !T.isStaff(u)) throw badRequest('Team members must be support staff (admin or provider)');
  }
  return { name, locationId, memberIds };
}

async function saveMembers(teamId, memberIds) {
  await db.run('DELETE FROM team_members WHERE team_id = ?', teamId);
  for (const m of memberIds) await db.run('INSERT INTO team_members (team_id, user_id) VALUES (?, ?)', teamId, m); // eslint-disable-line no-await-in-loop
}

router.post('/teams', adminOnly, async (req, res) => {
  const { name, locationId, memberIds } = await teamInput(req.body);
  const id = await db.tx(async () => {
    const tid = await db.insert('INSERT INTO teams (name, location_id) VALUES (?, ?)', name, locationId);
    await saveMembers(tid, memberIds);
    return tid;
  });
  await logActivity(req.user.id, 'create', 'team', id, locationId, { name });
  res.status(201).json({ id, name, location_id: locationId });
});

router.put('/teams/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  if (!await db.get('SELECT id FROM teams WHERE id = ?', id)) throw notFound('Team not found');
  const { name, locationId, memberIds } = await teamInput(req.body);
  await db.tx(async () => {
    await db.run('UPDATE teams SET name = ?, location_id = ? WHERE id = ?', name, locationId, id);
    await saveMembers(id, memberIds);
  });
  await logActivity(req.user.id, 'update', 'team', id, locationId, { name });
  res.json({ id, name, location_id: locationId });
});

router.delete('/teams/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  if ((await db.run('DELETE FROM teams WHERE id = ?', id)).changes === 0) throw notFound('Team not found');
  await logActivity(req.user.id, 'delete', 'team', id, null);
  res.status(204).send();
});

// ---------- SLA ----------
router.get('/sla', staffOnly, async (req, res) => {
  res.json(await db.all("SELECT * FROM sla_policies ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END"));
});

router.put('/sla', adminOnly, async (req, res) => {
  const rows = Array.isArray(req.body) ? req.body : [];
  const clean = rows.map((r) => {
    if (!T.PRIORITIES.includes(r?.priority)) throw badRequest('Invalid priority');
    const resp = Number(r.response_minutes);
    const resolve = Number(r.resolve_minutes);
    if (![resp, resolve].every((n) => Number.isInteger(n) && n > 0 && n <= 525600)) throw badRequest('SLA times must be whole minutes above 0');
    if (resolve < resp) throw badRequest('Resolve time must not be shorter than response time');
    return [r.priority, resp, resolve];
  });
  await db.tx(async () => {
    for (const [p, resp, resolve] of clean) {
      // eslint-disable-next-line no-await-in-loop
      await db.run('UPDATE sla_policies SET response_minutes = ?, resolve_minutes = ? WHERE priority = ?', resp, resolve, p);
    }
    // Open tickets follow the new targets.
    const open = await db.all("SELECT id FROM tickets WHERE status IN ('new', 'open', 'in_progress', 'pending')");
    for (const t of open) await T.applySla(t.id); // eslint-disable-line no-await-in-loop
  });
  await logActivity(req.user.id, 'update', 'sla', null, null);
  res.json(await db.all('SELECT * FROM sla_policies'));
});

// ---------- canned replies ----------
router.get('/canned', staffOnly, async (req, res) => {
  res.json(await db.all('SELECT c.id, c.title, c.body, u.username AS created_by_name FROM canned_responses c LEFT JOIN users u ON c.created_by = u.id ORDER BY c.title'));
});

const cannedInput = (b) => {
  const title = cleanText(b?.title, 'Title', 120);
  const body = cleanText(b?.body, 'Text', 10000);
  if (!title) throw badRequest('Title is required');
  if (!body) throw badRequest('Text is required');
  return { title, body };
};

router.post('/canned', staffOnly, async (req, res) => {
  const { title, body } = cannedInput(req.body);
  const id = await db.insert('INSERT INTO canned_responses (title, body, created_by) VALUES (?, ?, ?)', title, body, req.user.id);
  res.status(201).json({ id, title, body });
});

router.put('/canned/:id', staffOnly, async (req, res) => {
  const id = idParam(req);
  const { title, body } = cannedInput(req.body);
  if ((await db.run('UPDATE canned_responses SET title = ?, body = ? WHERE id = ?', title, body, id)).changes === 0) throw notFound();
  res.json({ id, title, body });
});

router.delete('/canned/:id', staffOnly, async (req, res) => {
  await db.run('DELETE FROM canned_responses WHERE id = ?', idParam(req));
  res.status(204).send();
});

// ---------- recurring maintenance ----------
router.get('/recurring', staffOnly, async (req, res) => {
  res.json(await db.all(`SELECT r.*, l.name AS location_name, d.type AS device_type, d.label AS device_label,
      tm.name AS team_name, u.username AS assignee_name
    FROM recurring_tickets r LEFT JOIN locations l ON r.location_id = l.id LEFT JOIN devices d ON r.device_id = d.id
    LEFT JOIN teams tm ON r.team_id = tm.id LEFT JOIN users u ON r.assignee_id = u.id ORDER BY r.next_run_at`));
});

async function recurringInput(b) {
  const title = cleanText(b?.title, 'Title', 200);
  if (!title) throw badRequest('Title is required');
  const description = cleanText(b?.description, 'Description', 5000);
  const category = b?.category ? b.category : 'maintenance';
  if (!T.CATEGORIES.includes(category)) throw badRequest('Invalid category');
  const priority = b?.priority || 'medium';
  if (!T.PRIORITIES.includes(priority)) throw badRequest('Invalid priority');
  const locationId = optionalId(b?.location_id, 'location');
  if (!locationId || !await db.get('SELECT id FROM locations WHERE id = ?', locationId)) throw badRequest('Invalid location');
  const deviceId = optionalId(b?.device_id, 'device');
  if (deviceId) {
    const d = await db.get('SELECT p.location_id FROM devices d JOIN places p ON d.place_id = p.id WHERE d.id = ?', deviceId);
    if (!d || d.location_id !== locationId) throw badRequest('The device is not in this location');
  }
  const teamId = optionalId(b?.team_id, 'team');
  if (teamId && !await db.get('SELECT id FROM teams WHERE id = ?', teamId)) throw badRequest('Invalid team');
  const assigneeId = optionalId(b?.assignee_id, 'assignee');
  if (assigneeId) {
    const u = await db.get('SELECT role FROM users WHERE id = ?', assigneeId);
    if (!u || !T.isStaff(u)) throw badRequest('Invalid assignee');
  }
  const intervalDays = Number(b?.interval_days);
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 3660) throw badRequest('Repeat every must be 1 to 3660 days');
  const next = b?.next_run_at ? new Date(b.next_run_at) : new Date();
  if (Number.isNaN(next.getTime())) throw badRequest('Invalid start date');
  const active = b?.active !== false;
  return { title, description, category, priority, locationId, deviceId, teamId, assigneeId, intervalDays, next, active };
}

router.post('/recurring', staffOnly, async (req, res) => {
  const r = await recurringInput(req.body);
  const id = await db.insert(`INSERT INTO recurring_tickets (title, description, category, priority, location_id, device_id, team_id,
      assignee_id, interval_days, next_run_at, active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  r.title, r.description, r.category, r.priority, r.locationId, r.deviceId, r.teamId, r.assigneeId, r.intervalDays, r.next, r.active, req.user.id);
  await logActivity(req.user.id, 'create', 'recurring_ticket', id, r.locationId, { title: r.title });
  res.status(201).json(await db.get('SELECT * FROM recurring_tickets WHERE id = ?', id));
});

router.put('/recurring/:id', staffOnly, async (req, res) => {
  const id = idParam(req);
  const r = await recurringInput(req.body);
  const changed = await db.run(`UPDATE recurring_tickets SET title = ?, description = ?, category = ?, priority = ?, location_id = ?,
      device_id = ?, team_id = ?, assignee_id = ?, interval_days = ?, next_run_at = ?, active = ? WHERE id = ?`,
  r.title, r.description, r.category, r.priority, r.locationId, r.deviceId, r.teamId, r.assigneeId, r.intervalDays, r.next, r.active, id);
  if (changed.changes === 0) throw notFound();
  await logActivity(req.user.id, 'update', 'recurring_ticket', id, r.locationId, { title: r.title });
  res.json(await db.get('SELECT * FROM recurring_tickets WHERE id = ?', id));
});

router.delete('/recurring/:id', staffOnly, async (req, res) => {
  const id = idParam(req);
  await db.run('DELETE FROM recurring_tickets WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'recurring_ticket', id, null);
  res.status(204).send();
});

// ---------- knowledge base ----------
router.get('/kb', async (req, res) => {
  const staff = T.isStaff(req.user);
  const where = staff ? ['TRUE'] : ['a.published'];
  const params = [];
  const q = cleanText(req.query.q, 'Search', 200);
  let score = '0';
  if (q) {
    // Any word matches; more matching words rank higher.
    const words = [...new Set(q.toLowerCase().split(/[\s,.;:!?؟،]+/).filter((w) => w.length >= 2))].slice(0, 8);
    if (words.length) {
      score = words.map(() => "(CASE WHEN a.title ILIKE ? THEN 3 ELSE 0 END + CASE WHEN a.body ILIKE ? THEN 1 ELSE 0 END)").join(' + ');
      words.forEach((w) => params.push(`%${w}%`, `%${w}%`));
      where.push(`(${score}) > 0`);
      words.forEach((w) => params.push(`%${w}%`, `%${w}%`));
    }
  }
  if (req.query.category) {
    if (!T.CATEGORIES.includes(req.query.category)) throw badRequest('Invalid category');
    where.push('a.category = ?');
    params.push(req.query.category);
  }
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);
  const rows = await db.all(`SELECT a.id, a.title, a.category, a.published, a.views, a.updated_at, LEFT(a.body, 240) AS excerpt,
      ${score} AS score
    FROM kb_articles a WHERE ${where.join(' AND ')} ORDER BY score DESC, a.views DESC, a.id DESC LIMIT ${limit}`, ...params);
  res.json(rows);
});

router.get('/kb/:id', async (req, res) => {
  const id = idParam(req);
  const a = await db.get(`SELECT a.*, cu.username AS created_by_name, uu.username AS updated_by_name FROM kb_articles a
    LEFT JOIN users cu ON a.created_by = cu.id LEFT JOIN users uu ON a.updated_by = uu.id WHERE a.id = ?`, id);
  if (!a || (!a.published && !T.isStaff(req.user))) throw notFound('Article not found');
  await db.run('UPDATE kb_articles SET views = views + 1 WHERE id = ?', id);
  res.json(a);
});

const articleInput = (b) => {
  const title = cleanText(b?.title, 'Title', 200);
  const body = cleanText(b?.body, 'Text', 50000);
  if (!title) throw badRequest('Title is required');
  if (!body) throw badRequest('Text is required');
  const category = b?.category || 'other';
  if (!T.CATEGORIES.includes(category)) throw badRequest('Invalid category');
  return { title, body, category, published: b?.published !== false };
};

router.post('/kb', staffOnly, async (req, res) => {
  const a = articleInput(req.body);
  const id = await db.insert('INSERT INTO kb_articles (title, body, category, published, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)',
    a.title, a.body, a.category, a.published, req.user.id, req.user.id);
  await logActivity(req.user.id, 'create', 'kb_article', id, null, { title: a.title });
  res.status(201).json({ id, ...a });
});

router.put('/kb/:id', staffOnly, async (req, res) => {
  const id = idParam(req);
  const a = articleInput(req.body);
  const r = await db.run('UPDATE kb_articles SET title = ?, body = ?, category = ?, published = ?, updated_by = ?, updated_at = now() WHERE id = ?',
    a.title, a.body, a.category, a.published, req.user.id, id);
  if (r.changes === 0) throw notFound('Article not found');
  await logActivity(req.user.id, 'update', 'kb_article', id, null, { title: a.title });
  res.json({ id, ...a });
});

router.delete('/kb/:id', staffOnly, async (req, res) => {
  const id = idParam(req);
  await db.run('DELETE FROM kb_articles WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'kb_article', id, null);
  res.status(204).send();
});

// ---------- notifications ----------
router.get('/notifications', async (req, res) => {
  const rows = await db.all(`SELECT n.id, n.ticket_id, n.kind, n.data, n.read_at, n.created_at, u.username AS actor_name
    FROM notifications n LEFT JOIN users u ON n.actor_id = u.id WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 50`, req.user.id);
  const { c } = await db.get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL', req.user.id);
  res.json({ unread: c, items: rows.map((r) => ({ ...r, data: r.data ? JSON.parse(r.data) : {} })) });
});

router.post('/notifications/read', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(toId).filter(Boolean).slice(0, 500) : null;
  if (ids && ids.length) {
    await db.run(`UPDATE notifications SET read_at = now() WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`, req.user.id, ...ids);
  } else if (req.body?.all === true) {
    await db.run('UPDATE notifications SET read_at = now() WHERE user_id = ? AND read_at IS NULL', req.user.id);
  } else {
    throw badRequest('Nothing to mark as read');
  }
  res.json({ ok: true });
});

module.exports = router;
