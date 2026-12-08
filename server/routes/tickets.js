const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const db = require('../db');
const config = require('../config');
const storage = require('../lib/storage');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { logActivity } = require('../lib/activity');
const { requireAuth } = require('../middleware/auth');
const T = require('../lib/tickets');

const router = express.Router();

// ---------- e-mail to ticket (webhook, before login is required) ----------
// An inbound e-mail service (Brevo, Mailgun, Cloudflare Email Workers...) posts JSON {from, subject, text}
// with header "x-inbound-token". Only senders who are users of the app are accepted.
// A subject containing [TK-00012] adds a reply to that ticket; anything else opens a new ticket.
router.post('/inbound-email', express.json({ limit: '1mb' }), async (req, res) => {
  const token = String(req.get('x-inbound-token') || '');
  const expected = config.inboundEmailToken || '';
  const ok = expected && token.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  if (!ok) throw forbidden();
  const from = String(req.body?.from || '').match(/[^\s<>"]+@[^\s<>"]+/)?.[0]?.toLowerCase();
  const subject = cleanText(String(req.body?.subject || '').slice(0, 300), 'Subject', 300) || '(no subject)';
  const text = cleanText(String(req.body?.text || '').slice(0, 20000), 'Text', 20000) || '';
  const user = from && await db.get('SELECT id, username, role, location_id FROM users WHERE LOWER(email) = ?', from);
  if (!user) return res.status(202).json({ ignored: 'unknown sender' });

  const ref = subject.match(/\[TK-0*(\d+)\]/i);
  if (ref) {
    const ticket = await T.getTicket(Number(ref[1]));
    if (!ticket || !(await T.canView(user, ticket)) || user.role === 'viewer') return res.status(202).json({ ignored: 'no access' });
    if (!text) return res.status(202).json({ ignored: 'empty' });
    await addComment(user, ticket, text, false, []);
    return res.status(201).json({ ticket_id: ticket.id, comment: true });
  }
  if (user.role === 'viewer' || (!T.isStaff(user) && !user.location_id)) return res.status(202).json({ ignored: 'cannot open tickets' });
  const id = await createTicket(user, {
    title: subject.slice(0, 200), description: text, type: 'incident', category: 'email', priority: 'medium',
    location_id: user.location_id, source: 'email',
  });
  res.status(201).json({ ticket_id: id });
});

router.use(requireAuth);

// ---------- helpers ----------
const pick = (value, list, field, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (!list.includes(value)) throw badRequest(`Invalid ${field}`);
  return value;
};

async function deviceLocation(deviceId) {
  const row = await db.get('SELECT d.id, p.location_id FROM devices d LEFT JOIN places p ON d.place_id = p.id WHERE d.id = ?', deviceId);
  if (!row) throw badRequest('Invalid device');
  return row.location_id;
}

async function assertStaffUser(userId, field = 'assignee') {
  const u = await db.get('SELECT id, role FROM users WHERE id = ?', userId);
  if (!u || !T.isStaff(u)) throw badRequest(`Invalid ${field}`);
}

async function assertParent(parentId, ticketId) {
  if (parentId === ticketId) throw badRequest('A ticket cannot be linked to itself');
  const p = await db.get('SELECT id, type, parent_id FROM tickets WHERE id = ?', parentId);
  if (!p) throw badRequest('Invalid parent ticket');
  if (!['problem', 'change'].includes(p.type)) throw badRequest('Tickets can only be linked to a problem or a change');
  if (ticketId && p.parent_id === ticketId) throw badRequest('A ticket cannot be linked to itself');
}

async function loadVisible(req) {
  const id = toId(req.params.id);
  const ticket = id && await T.getTicket(id);
  if (!ticket || !(await T.canView(req.user, ticket))) throw notFound('Ticket not found');
  return ticket;
}

/** Creates a ticket and returns its id. `user` is who opens it; staff may open it for someone else. */
async function createTicket(user, input) {
  const staff = T.isStaff(user);
  const title = cleanText(input.title, 'Title', 200);
  if (!title) throw badRequest('Title is required');
  const description = cleanText(input.description, 'Description', 20000);
  const type = pick(input.type, T.TYPES, 'type', 'incident');
  if (!staff && !['incident', 'service_request'].includes(type)) throw forbidden('Only support staff can open problems and changes');
  const category = pick(input.category, T.CATEGORIES, 'category', 'other');
  const priority = pick(input.priority, T.PRIORITIES, 'priority', 'medium');
  const source = input.source && T.SOURCES.includes(input.source) ? input.source : (staff ? 'staff' : 'portal');

  let deviceId = optionalId(input.device_id, 'device');
  let locationId = optionalId(input.location_id, 'location');
  if (deviceId) {
    const devLoc = await deviceLocation(deviceId);
    if (!locationId) locationId = devLoc;
    if (devLoc && locationId !== devLoc) throw badRequest('The device is not in this location');
  }
  if (!staff) {
    if (!user.location_id) throw badRequest('No location assigned');
    if (locationId && locationId !== user.location_id) throw forbidden('Cannot open tickets for another location');
    locationId = user.location_id;
  }
  if (locationId && !await db.get('SELECT id FROM locations WHERE id = ?', locationId)) throw badRequest('Invalid location');
  if (!locationId && !staff) throw badRequest('Invalid location');

  let requesterId = user.id;
  let assigneeId = null;
  let teamId = null;
  let parentId = null;
  if (staff) {
    requesterId = optionalId(input.requester_id, 'requester') || user.id;
    if (!await db.get('SELECT id FROM users WHERE id = ?', requesterId)) throw badRequest('Invalid requester');
    assigneeId = optionalId(input.assignee_id, 'assignee');
    if (assigneeId) await assertStaffUser(assigneeId);
    teamId = optionalId(input.team_id, 'team');
    if (teamId && !await db.get('SELECT id FROM teams WHERE id = ?', teamId)) throw badRequest('Invalid team');
    parentId = optionalId(input.parent_id, 'parent ticket');
    if (parentId) await assertParent(parentId, null);
  } else if (input.requester_id || input.assignee_id || input.team_id || input.parent_id) {
    throw forbidden('Only support staff can set these fields');
  }
  // Automatic routing: the location's team picks up new tickets.
  if (!teamId && locationId) teamId = (await db.get('SELECT id FROM teams WHERE location_id = ? ORDER BY id LIMIT 1', locationId))?.id ?? null;
  if (!deviceId) deviceId = null;

  const id = await db.tx(async () => {
    const newId = await db.insert(`
      INSERT INTO tickets (title, description, type, category, priority, status, source, location_id, requester_id,
        assignee_id, team_id, device_id, parent_id, approval_status, recurring_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    title, description, type, category, priority, assigneeId ? 'open' : 'new', source, locationId, requesterId,
    assigneeId, teamId, deviceId, parentId, type === 'change' ? 'pending' : null, input.recurring_id || null);
    await T.applySla(newId);
    await T.recordEvent(newId, user.id, 'created', null, type);
    if (requesterId !== user.id && !staff) await db.run('INSERT INTO ticket_watchers (ticket_id, user_id) VALUES (?, ?)', newId, user.id);
    return newId;
  });
  const ticket = await T.getTicket(id);
  await logActivity(user.id, 'create', 'ticket', id, locationId, { title });
  if (assigneeId) await T.notify([assigneeId], ticket, 'assigned', user.id);
  else await T.notify(await T.triageRecipients(ticket), ticket, 'new_ticket', user.id);
  if (type === 'change') {
    const admins = await db.all("SELECT id FROM users WHERE role = 'admin'");
    await T.notify(admins.map((a) => a.id), ticket, 'approval', user.id);
  }
  return id;
}

/** Adds a reply or an internal note (staff only) with attachments; returns the comment. */
async function addComment(user, ticket, body, internal, files) {
  const staff = T.isStaff(user);
  if (internal && !staff) throw forbidden('Only support staff can write internal notes');
  const stored = [];
  try {
    const commentId = await db.tx(async () => {
      const cid = await db.insert('INSERT INTO ticket_comments (ticket_id, author_id, body, internal) VALUES (?, ?, ?, ?)',
        ticket.id, user.id, body, !!internal);
      for (const f of files) {
        const name = `ticket-${crypto.randomUUID()}`;
        // eslint-disable-next-line no-await-in-loop
        await storage.put(name, f.buffer, 'application/octet-stream');
        stored.push(name);
        // eslint-disable-next-line no-await-in-loop
        await db.run(`INSERT INTO ticket_attachments (ticket_id, comment_id, file_name, original_name, mime, size, internal, uploaded_by)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ticket.id, cid, name, f.originalname.slice(0, 200), f.mimetype || 'application/octet-stream', f.size, !!internal, user.id);
      }
      const updates = ['updated_at = now()'];
      // The first public reply from support staff answers the ticket (response SLA).
      if (staff && !internal && !ticket.first_response_at && ticket.requester_id !== user.id) updates.push('first_response_at = now()');
      // A reply from the requester while "pending" (waiting on them) brings the ticket back.
      if (!staff && ticket.status === 'pending') {
        updates.push("status = 'open'", 'paused_seconds = paused_seconds + EXTRACT(EPOCH FROM now() - paused_at)::int', 'paused_at = NULL');
      }
      await db.run(`UPDATE tickets SET ${updates.join(', ')} WHERE id = ?`, ticket.id);
      if (!staff && ticket.status === 'pending') {
        await T.applySla(ticket.id);
        await T.recordEvent(ticket.id, user.id, 'status', 'pending', 'open');
      }
      return cid;
    });
    const recipients = await T.followers(ticket, { staffOnly: internal });
    if (!internal && !ticket.assignee_id) recipients.push(...await T.triageRecipients(ticket));
    await T.notify(recipients, ticket, internal ? 'note' : 'comment', user.id);
    return db.get('SELECT * FROM ticket_comments WHERE id = ?', commentId);
  } catch (err) {
    await Promise.all(stored.map((n) => storage.remove(n).catch(() => {})));
    throw err;
  }
}

/** Applies a status change with its side effects (SLA pause, timestamps). Call inside a transaction. */
async function changeStatus(user, ticket, status, resolution) {
  if (status === ticket.status) return;
  if (ticket.type === 'change' && ['in_progress', 'resolved'].includes(status) && ticket.approval_status !== 'approved') {
    throw badRequest('A change must be approved first');
  }
  if (status === 'resolved' && !(resolution || ticket.resolution)) throw badRequest('Resolution is required to resolve a ticket');
  const sets = ['status = ?', 'updated_at = now()'];
  const params = [status];
  if (ticket.status === 'pending') sets.push('paused_seconds = paused_seconds + EXTRACT(EPOCH FROM now() - paused_at)::int', 'paused_at = NULL');
  if (status === 'pending') sets.push('paused_at = now()');
  if (status === 'resolved') sets.push('resolved_at = now()');
  if (status === 'closed') sets.push('closed_at = now()', 'resolved_at = COALESCE(resolved_at, now())');
  if (T.OPEN_STATUSES.includes(status)) sets.push('resolved_at = NULL', 'closed_at = NULL', 'rating = NULL', 'rating_comment = NULL');
  if (T.isStaff(user) && ticket.status === 'new') sets.push('first_response_at = COALESCE(first_response_at, now())');
  await db.run(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ?`, ...params, ticket.id);
  if (ticket.status === 'pending') await T.applySla(ticket.id);
  await T.recordEvent(ticket.id, user.id, 'status', ticket.status, status);
}

// ---------- reference data for the forms ----------
router.get('/meta', async (req, res) => {
  const staff = T.isStaff(req.user);
  res.json({
    types: T.TYPES,
    priorities: T.PRIORITIES,
    statuses: T.STATUSES,
    categories: T.CATEGORIES,
    staff: staff ? await db.all("SELECT id, username, role, location_id FROM users WHERE role IN ('admin', 'provider') ORDER BY username") : [],
    users: staff ? await db.all('SELECT id, username, role, location_id FROM users ORDER BY username') : [],
    teams: staff ? await db.all('SELECT id, name, location_id FROM teams ORDER BY name') : [],
    sla: await db.all("SELECT * FROM sla_policies ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END"),
    emailEnabled: !!(config.smtp.host && config.smtp.from),
    maxUploadMb: Math.floor(config.maxAttachmentBytes / (1024 * 1024)),
  });
});

// ---------- list ----------
const QUEUES = {
  all: () => ['TRUE', []],
  open: () => ["t.status IN ('new', 'open', 'in_progress', 'pending')", []],
  mine: (u) => ["t.assignee_id = ? AND t.status IN ('new', 'open', 'in_progress', 'pending')", [u.id]],
  team: (u) => ["t.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?) AND t.status IN ('new', 'open', 'in_progress', 'pending')", [u.id]],
  unassigned: () => ["t.assignee_id IS NULL AND t.status IN ('new', 'open', 'in_progress', 'pending')", []],
  overdue: () => [T.OVERDUE_SQL, []],
  pending_approval: () => ["t.type = 'change' AND t.approval_status = 'pending' AND t.status NOT IN ('resolved', 'closed')", []],
  requested: (u) => ['t.requester_id = ?', [u.id]],
  watching: (u) => ['EXISTS (SELECT 1 FROM ticket_watchers w WHERE w.ticket_id = t.id AND w.user_id = ?)', [u.id]],
  done: () => ["t.status IN ('resolved', 'closed')", []],
};

router.get('/', async (req, res) => {
  const vis = T.visibilityFilter(req.user);
  const where = [vis.sql];
  const params = [...vis.params];
  const queue = QUEUES[req.query.queue] || QUEUES.all;
  const [qs, qp] = queue(req.user);
  where.push(qs);
  params.push(...qp);
  const filters = { status: T.STATUSES, priority: T.PRIORITIES, category: T.CATEGORIES, type: T.TYPES };
  Object.entries(filters).forEach(([key, list]) => {
    const v = req.query[key];
    if (v) {
      if (!list.includes(v)) throw badRequest(`Invalid ${key}`);
      where.push(`t.${key} = ?`);
      params.push(v);
    }
  });
  ['location_id', 'device_id', 'assignee_id', 'requester_id', 'team_id', 'parent_id'].forEach((key) => {
    const id = optionalId(req.query[key], key.replace('_id', ''));
    if (id) { where.push(`t.${key} = ?`); params.push(id); }
  });
  const q = cleanText(req.query.q, 'Search', 200);
  if (q) {
    const num = q.match(/^(?:TK-)?0*(\d+)$/i);
    if (num) { where.push('(t.id = ? OR t.title ILIKE ?)'); params.push(Number(num[1]), `%${q}%`); }
    else { where.push('(t.title ILIKE ? OR t.description ILIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  }
  const limit = Math.min(parseInt(req.query.limit, 10) || 300, 1000);
  const rows = await db.all(`${T.ticketSelect} WHERE ${where.join(' AND ')}
    ORDER BY CASE WHEN t.status IN ('resolved', 'closed') THEN 1 ELSE 0 END,
      CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.id DESC
    LIMIT ${limit}`, ...params);
  res.json(rows.map(({ description, ...r }) => ({ ...r, number: T.ticketNumber(r.id) })));
});

router.get('/counts', async (req, res) => {
  // Polled every 30 s by open pages: a good moment to run due background jobs on serverless hosts.
  if (config.serverless) await require('../lib/ticketJobs').runTicketJobsIfDue();
  const vis = T.visibilityFilter(req.user);
  const count = async (name) => {
    const [qs, qp] = QUEUES[name](req.user);
    return (await db.get(`SELECT COUNT(*) AS c FROM tickets t WHERE ${vis.sql} AND ${qs}`, ...vis.params, ...qp)).c;
  };
  const names = T.isStaff(req.user)
    ? ['open', 'mine', 'team', 'unassigned', 'overdue', 'pending_approval', 'requested', 'watching']
    : ['open', 'requested', 'watching'];
  const out = {};
  for (const n of names) out[n] = await count(n); // eslint-disable-line no-await-in-loop
  res.json(out);
});

// ---------- reports (support staff) ----------
router.get('/reports', async (req, res) => {
  if (!T.isStaff(req.user)) throw forbidden();
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 3650);
  const lid = optionalId(req.query.location_id, 'location');
  const scope = ['t.created_at >= now() - (? * interval \'1 day\')'];
  const params = [days];
  if (lid) { scope.push('t.location_id = ?'); params.push(lid); }
  const w = scope.join(' AND ');
  const group = (col, join = '') => db.all(`SELECT ${col} AS key, COUNT(*) AS count FROM tickets t ${join} WHERE ${w} GROUP BY 1 ORDER BY 2 DESC`, ...params);
  const totals = await db.get(`SELECT COUNT(*) AS created,
      COUNT(*) FILTER (WHERE t.status IN ('resolved', 'closed')) AS resolved,
      COUNT(*) FILTER (WHERE t.status IN ('new', 'open', 'in_progress', 'pending')) AS open,
      COUNT(*) FILTER (WHERE ${T.OVERDUE_SQL}) AS overdue,
      ROUND(AVG(EXTRACT(EPOCH FROM t.first_response_at - t.created_at) / 60)::numeric, 1) AS avg_first_response_minutes,
      ROUND(AVG(EXTRACT(EPOCH FROM t.resolved_at - t.created_at) / 3600)::numeric, 1) AS avg_resolve_hours,
      ROUND(100.0 * COUNT(*) FILTER (WHERE t.first_response_at <= t.due_response_at)
        / NULLIF(COUNT(*) FILTER (WHERE t.first_response_at IS NOT NULL AND t.due_response_at IS NOT NULL), 0), 1) AS sla_response_pct,
      ROUND(100.0 * COUNT(*) FILTER (WHERE t.resolved_at <= t.due_resolve_at)
        / NULLIF(COUNT(*) FILTER (WHERE t.resolved_at IS NOT NULL AND t.due_resolve_at IS NOT NULL), 0), 1) AS sla_resolve_pct,
      ROUND(AVG(t.rating)::numeric, 2) AS csat_avg, COUNT(t.rating) AS csat_count
    FROM tickets t WHERE ${w}`, ...params);
  res.json({
    days,
    totals,
    byStatus: await group('t.status'),
    byPriority: await group('t.priority'),
    byCategory: await group('t.category'),
    byType: await group('t.type'),
    byLocation: await group("COALESCE(l.name, '-')", 'LEFT JOIN locations l ON t.location_id = l.id'),
    byAssignee: await db.all(`SELECT COALESCE(u.username, '-') AS name,
        COUNT(*) FILTER (WHERE t.status IN ('new', 'open', 'in_progress', 'pending')) AS open,
        COUNT(*) FILTER (WHERE t.status IN ('resolved', 'closed')) AS resolved,
        ROUND(AVG(EXTRACT(EPOCH FROM t.resolved_at - t.created_at) / 3600)::numeric, 1) AS avg_resolve_hours,
        ROUND(AVG(t.rating)::numeric, 2) AS csat_avg
      FROM tickets t LEFT JOIN users u ON t.assignee_id = u.id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC, 3 DESC`, ...params),
    topDevices: await db.all(`SELECT t.device_id, d.type, d.label, d.serial_number, COUNT(*) AS count
      FROM tickets t JOIN devices d ON t.device_id = d.id WHERE ${w} GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC LIMIT 10`, ...params),
    perDay: await db.all(`SELECT to_char(day, 'YYYY-MM-DD') AS date,
        (SELECT COUNT(*) FROM tickets t WHERE ${w} AND t.created_at::date = day) AS created,
        (SELECT COUNT(*) FROM tickets t WHERE ${w} AND t.resolved_at::date = day) AS resolved
      FROM generate_series((now() - (LEAST(?, 90) - 1) * interval '1 day')::date, now()::date, interval '1 day') AS day
      ORDER BY 1`, ...params, ...params, days),
  });
});

// ---------- create ----------
router.post('/', async (req, res) => {
  if (req.user.role === 'viewer') throw forbidden('Viewer cannot open tickets');
  const id = await createTicket(req.user, req.body || {});
  res.status(201).json({ ...(await T.getTicket(id)), number: T.ticketNumber(id) });
});

// ---------- one ticket ----------
router.get('/:id', async (req, res) => {
  const ticket = await loadVisible(req);
  const staff = T.isStaff(req.user);
  const hideInternal = staff ? '' : ' AND NOT c.internal';
  const comments = await db.all(`SELECT c.id, c.body, c.internal, c.created_at, c.author_id, u.username AS author_name, u.role AS author_role
    FROM ticket_comments c LEFT JOIN users u ON c.author_id = u.id WHERE c.ticket_id = ?${hideInternal} ORDER BY c.id`, ticket.id);
  const attachments = await db.all(`SELECT id, comment_id, original_name, mime, size, internal, created_at FROM ticket_attachments
    WHERE ticket_id = ?${staff ? '' : ' AND NOT internal'} ORDER BY id`, ticket.id);
  const events = await db.all(`SELECT e.id, e.field, e.old_value, e.new_value, e.created_at, u.username AS actor_name
    FROM ticket_events e LEFT JOIN users u ON e.actor_id = u.id WHERE e.ticket_id = ? ORDER BY e.id`, ticket.id);
  const watchers = await db.all(`SELECT u.id, u.username FROM ticket_watchers w JOIN users u ON w.user_id = u.id
    WHERE w.ticket_id = ? ORDER BY u.username`, ticket.id);
  const vis = T.visibilityFilter(req.user);
  const children = await db.all(`SELECT t.id, t.title, t.status, t.priority, t.type FROM tickets t
    WHERE (t.parent_id = ? OR t.merged_into_id = ?) AND ${vis.sql} ORDER BY t.id`, ticket.id, ticket.id, ...vis.params);
  const participant = await T.isParticipant(req.user, ticket);
  const finished = ['resolved', 'closed'].includes(ticket.status);
  const recentlyFinished = finished && (Date.now() - new Date(ticket.resolved_at || ticket.closed_at || ticket.updated_at).getTime()) < T.REOPEN_DAYS * 864e5;
  const { description } = ticket;
  res.json({
    ...ticket,
    description,
    number: T.ticketNumber(ticket.id),
    comments: comments.map((c) => ({ ...c, attachments: attachments.filter((a) => a.comment_id === c.id) })),
    events,
    watchers,
    children,
    watching: watchers.some((w) => w.id === req.user.id),
    can: {
      edit: staff,
      comment: staff || participant,
      internal: staff,
      close: (staff || participant) && ticket.status !== 'closed',
      reopen: (staff || participant) && finished && !ticket.merged_into_id && (staff || recentlyFinished),
      rate: ticket.requester_id === req.user.id && finished,
      approve: req.user.role === 'admin' && ticket.type === 'change' && ticket.approval_status === 'pending',
      merge: staff && !ticket.merged_into_id,
      delete: req.user.role === 'admin',
      watch: req.user.role !== 'viewer',
    },
  });
});

router.patch('/:id', async (req, res) => {
  const ticket = await loadVisible(req);
  if (!T.isStaff(req.user)) throw forbidden('Only support staff can edit tickets');
  if (ticket.merged_into_id) throw badRequest('This ticket was merged into another one');
  const b = req.body || {};
  const sets = [];
  const params = [];
  const events = [];
  const set = (col, value) => {
    if (value === ticket[col] || (value == null && ticket[col] == null)) return;
    sets.push(`${col} = ?`);
    params.push(value);
    events.push([col, ticket[col], value]);
  };
  if ('title' in b) {
    const title = cleanText(b.title, 'Title', 200);
    if (!title) throw badRequest('Title is required');
    set('title', title);
  }
  if ('description' in b) set('description', cleanText(b.description, 'Description', 20000));
  if ('resolution' in b) set('resolution', cleanText(b.resolution, 'Resolution', 5000));
  if ('type' in b) {
    const type = pick(b.type, T.TYPES, 'type', ticket.type);
    set('type', type);
    if (type === 'change' && !ticket.approval_status) set('approval_status', 'pending');
    if (type !== 'change' && ticket.approval_status) set('approval_status', null);
  }
  if ('category' in b) set('category', pick(b.category, T.CATEGORIES, 'category', ticket.category));
  if ('priority' in b) set('priority', pick(b.priority, T.PRIORITIES, 'priority', ticket.priority));
  if ('assignee_id' in b) {
    const a = optionalId(b.assignee_id, 'assignee');
    if (a) await assertStaffUser(a);
    set('assignee_id', a);
  }
  if ('team_id' in b) {
    const teamId = optionalId(b.team_id, 'team');
    if (teamId && !await db.get('SELECT id FROM teams WHERE id = ?', teamId)) throw badRequest('Invalid team');
    set('team_id', teamId);
  }
  if ('location_id' in b) {
    const lid = optionalId(b.location_id, 'location');
    if (lid && !await db.get('SELECT id FROM locations WHERE id = ?', lid)) throw badRequest('Invalid location');
    set('location_id', lid);
  }
  if ('device_id' in b) {
    const did = optionalId(b.device_id, 'device');
    if (did) {
      const devLoc = await deviceLocation(did);
      const lid = 'location_id' in b ? optionalId(b.location_id, 'location') : ticket.location_id;
      if (devLoc && lid && devLoc !== lid) throw badRequest('The device is not in this location');
    }
    set('device_id', did);
  }
  if ('requester_id' in b) {
    const rid = optionalId(b.requester_id, 'requester');
    if (!rid || !await db.get('SELECT id FROM users WHERE id = ?', rid)) throw badRequest('Invalid requester');
    set('requester_id', rid);
  }
  if ('parent_id' in b) {
    const pid = optionalId(b.parent_id, 'parent ticket');
    if (pid) await assertParent(pid, ticket.id);
    set('parent_id', pid);
  }
  const status = 'status' in b ? pick(b.status, T.STATUSES, 'status', ticket.status) : ticket.status;
  if (!sets.length && status === ticket.status) return res.json({ ...ticket, number: T.ticketNumber(ticket.id) });

  await db.tx(async () => {
    if (sets.length) {
      // Assigning a new ticket opens it.
      if (ticket.status === 'new' && status === 'new' && b.assignee_id && events.some(([c]) => c === 'assignee_id')) {
        sets.push("status = 'open'");
        events.push(['status', 'new', 'open']);
      }
      await db.run(`UPDATE tickets SET ${sets.join(', ')}, updated_at = now() WHERE id = ?`, ...params, ticket.id);
      for (const [field, oldV, newV] of events) await T.recordEvent(ticket.id, req.user.id, field, oldV, newV); // eslint-disable-line no-await-in-loop
      if (events.some(([c]) => c === 'priority')) await T.applySla(ticket.id);
    }
    if (status !== ticket.status) {
      const fresh = await db.get('SELECT * FROM tickets WHERE id = ?', ticket.id);
      await changeStatus(req.user, fresh, status, b.resolution);
    }
  });

  const updated = await T.getTicket(ticket.id);
  await logActivity(req.user.id, 'update', 'ticket', ticket.id, updated.location_id, { fields: events.map(([c]) => c), status });
  const changedAssignee = events.find(([c]) => c === 'assignee_id');
  if (changedAssignee && changedAssignee[2]) await T.notify([changedAssignee[2]], updated, 'assigned', req.user.id);
  if (updated.status !== ticket.status) await T.notify(await T.followers(updated), updated, 'status', req.user.id, { status: updated.status });
  res.json({ ...updated, number: T.ticketNumber(updated.id) });
});

// ---------- conversation ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxAttachmentBytes, files: 5, fields: 5 } });
const acceptFiles = (req, res, next) => upload.array('files', 5)(req, res, (err) => {
  if (!err) return next();
  if (err instanceof multer.MulterError) {
    return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'Invalid upload'));
  }
  return next(err);
});

router.post('/:id/comments', acceptFiles, async (req, res) => {
  const ticket = await loadVisible(req);
  const staff = T.isStaff(req.user);
  if (!staff && !(await T.isParticipant(req.user, ticket))) throw forbidden();
  if (ticket.merged_into_id) throw badRequest('This ticket was merged into another one');
  const files = req.files || [];
  const body = cleanText(req.body?.body, 'Comment', 20000) || (files.length ? '📎' : null);
  if (!body) throw badRequest('Comment is required');
  const internal = req.body?.internal === true || req.body?.internal === 'true';
  const comment = await addComment(req.user, ticket, body, internal, files);
  res.status(201).json(comment);
});

/** Image types shown inline; everything else downloads, so an uploaded file can never run as a page. */
function sniffImage(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 6 && /^GIF8[79]a/.test(buf.toString('ascii', 0, 6))) return 'image/gif';
  return null;
}

router.get('/:id/attachments/:aid', async (req, res) => {
  const ticket = await loadVisible(req);
  const aid = toId(req.params.aid);
  const att = aid && await db.get('SELECT * FROM ticket_attachments WHERE id = ? AND ticket_id = ?', aid, ticket.id);
  if (!att || (att.internal && !T.isStaff(req.user))) throw notFound('Attachment not found');
  const buf = await storage.get(att.file_name);
  if (!buf) throw notFound('Attachment not found');
  const image = sniffImage(buf);
  const safeName = att.original_name.replace(/[^\w.\- ]+/g, '_');
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  res.set('Content-Disposition', `${image && req.query.download === undefined ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(att.original_name)}`);
  res.type(image || 'application/octet-stream').send(buf);
});

// ---------- requester actions ----------
router.post('/:id/close', async (req, res) => {
  const ticket = await loadVisible(req);
  if (!T.isStaff(req.user) && !(await T.isParticipant(req.user, ticket))) throw forbidden();
  if (ticket.status === 'closed') throw badRequest('Ticket is already closed');
  await db.tx(() => changeStatus(req.user, ticket, 'closed', null));
  const updated = await T.getTicket(ticket.id);
  await T.notify(await T.followers(updated), updated, 'status', req.user.id, { status: 'closed' });
  res.json({ ...updated, number: T.ticketNumber(updated.id) });
});

router.post('/:id/reopen', async (req, res) => {
  const ticket = await loadVisible(req);
  const staff = T.isStaff(req.user);
  if (!staff && !(await T.isParticipant(req.user, ticket))) throw forbidden();
  if (!['resolved', 'closed'].includes(ticket.status) || ticket.merged_into_id) throw badRequest('Only resolved or closed tickets can be reopened');
  const finishedAt = new Date(ticket.resolved_at || ticket.closed_at || ticket.updated_at).getTime();
  if (!staff && Date.now() - finishedAt > T.REOPEN_DAYS * 864e5) throw badRequest('This ticket is too old to reopen; open a new one');
  const reason = cleanText(req.body?.reason, 'Reason', 5000);
  await db.tx(async () => {
    await changeStatus(req.user, ticket, 'open', null);
    if (reason) await db.run('INSERT INTO ticket_comments (ticket_id, author_id, body, internal) VALUES (?, ?, ?, false)', ticket.id, req.user.id, reason);
  });
  const updated = await T.getTicket(ticket.id);
  const recipients = await T.followers(updated);
  if (!updated.assignee_id) recipients.push(...await T.triageRecipients(updated));
  await T.notify(recipients, updated, 'status', req.user.id, { status: 'open' });
  res.json({ ...updated, number: T.ticketNumber(updated.id) });
});

router.post('/:id/rate', async (req, res) => {
  const ticket = await loadVisible(req);
  if (ticket.requester_id !== req.user.id) throw forbidden('Only the requester can rate a ticket');
  if (!['resolved', 'closed'].includes(ticket.status)) throw badRequest('Only resolved or closed tickets can be rated');
  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw badRequest('Rating must be from 1 to 5');
  const comment = cleanText(req.body?.comment, 'Comment', 2000);
  await db.run('UPDATE tickets SET rating = ?, rating_comment = ?, updated_at = now() WHERE id = ?', rating, comment, ticket.id);
  await T.recordEvent(ticket.id, req.user.id, 'rating', ticket.rating, rating);
  res.json({ ...(await T.getTicket(ticket.id)), number: T.ticketNumber(ticket.id) });
});

// ---------- watchers ----------
router.post('/:id/watchers', async (req, res) => {
  const ticket = await loadVisible(req);
  if (req.user.role === 'viewer') throw forbidden();
  const uid = optionalId(req.body?.user_id, 'user') || req.user.id;
  if (uid !== req.user.id && !T.isStaff(req.user)) throw forbidden('Only support staff can add other watchers');
  const u = await db.get('SELECT id, role, location_id FROM users WHERE id = ?', uid);
  if (!u) throw badRequest('Invalid user');
  await db.run('INSERT INTO ticket_watchers (ticket_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', ticket.id, uid);
  res.status(201).json({ ok: true });
});

router.delete('/:id/watchers/:uid', async (req, res) => {
  const ticket = await loadVisible(req);
  const uid = toId(req.params.uid);
  if (!uid) throw badRequest('Invalid user');
  if (uid !== req.user.id && !T.isStaff(req.user)) throw forbidden();
  await db.run('DELETE FROM ticket_watchers WHERE ticket_id = ? AND user_id = ?', ticket.id, uid);
  res.status(204).send();
});

// ---------- merge, approval, delete ----------
router.post('/:id/merge', async (req, res) => {
  const ticket = await loadVisible(req);
  if (!T.isStaff(req.user)) throw forbidden();
  if (ticket.merged_into_id) throw badRequest('This ticket was merged into another one');
  const intoId = optionalId(req.body?.into_id, 'ticket');
  const target = intoId && await T.getTicket(intoId);
  if (!target || target.id === ticket.id) throw badRequest('Invalid ticket to merge into');
  if (target.merged_into_id) throw badRequest('Cannot merge into a ticket that was itself merged');
  await db.tx(async () => {
    await db.run(`UPDATE tickets SET merged_into_id = ?, status = 'closed', closed_at = now(), paused_at = NULL,
      resolution = COALESCE(resolution, ?), updated_at = now() WHERE id = ?`, target.id, `Merged into ${T.ticketNumber(target.id)}`, ticket.id);
    await db.run(`INSERT INTO ticket_comments (ticket_id, author_id, body, internal) VALUES (?, ?, ?, false)`,
      target.id, req.user.id, `${T.ticketNumber(ticket.id)}: ${ticket.title}${ticket.description ? `\n\n${ticket.description}` : ''}`);
    // The other requester and watchers follow the surviving ticket.
    await db.run(`INSERT INTO ticket_watchers (ticket_id, user_id)
      SELECT ?, user_id FROM ticket_watchers WHERE ticket_id = ? ON CONFLICT DO NOTHING`, target.id, ticket.id);
    if (ticket.requester_id && ticket.requester_id !== target.requester_id) {
      await db.run('INSERT INTO ticket_watchers (ticket_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', target.id, ticket.requester_id);
    }
    await T.recordEvent(ticket.id, req.user.id, 'merged_into', null, T.ticketNumber(target.id));
    await T.recordEvent(target.id, req.user.id, 'merged_from', null, T.ticketNumber(ticket.id));
  });
  const merged = await T.getTicket(ticket.id);
  await T.notify(await T.followers(merged), merged, 'merged', req.user.id, { into: T.ticketNumber(target.id) });
  res.json({ ...merged, number: T.ticketNumber(merged.id) });
});

router.post('/:id/approval', async (req, res) => {
  const ticket = await loadVisible(req);
  if (req.user.role !== 'admin') throw forbidden('Only admins can approve changes');
  if (ticket.type !== 'change' || ticket.approval_status !== 'pending') throw badRequest('Nothing to approve');
  const decision = pick(req.body?.decision, ['approved', 'rejected'], 'decision');
  if (!decision) throw badRequest('Invalid decision');
  const note = cleanText(req.body?.comment, 'Comment', 5000);
  await db.tx(async () => {
    await db.run('UPDATE tickets SET approval_status = ?, approved_by = ?, updated_at = now() WHERE id = ?', decision, req.user.id, ticket.id);
    await T.recordEvent(ticket.id, req.user.id, 'approval_status', 'pending', decision);
    if (note) await db.run('INSERT INTO ticket_comments (ticket_id, author_id, body, internal) VALUES (?, ?, ?, false)', ticket.id, req.user.id, note);
  });
  const updated = await T.getTicket(ticket.id);
  await T.notify(await T.followers(updated), updated, 'approval_result', req.user.id, { decision });
  res.json({ ...updated, number: T.ticketNumber(updated.id) });
});

router.delete('/:id', async (req, res) => {
  const ticket = await loadVisible(req);
  if (req.user.role !== 'admin') throw forbidden('Only admins can delete tickets');
  const files = await db.all('SELECT file_name FROM ticket_attachments WHERE ticket_id = ?', ticket.id);
  await db.run('DELETE FROM tickets WHERE id = ?', ticket.id);
  await Promise.all(files.map((f) => storage.remove(f.file_name).catch(() => {})));
  await logActivity(req.user.id, 'delete', 'ticket', ticket.id, ticket.location_id, { title: ticket.title });
  res.status(204).send();
});

module.exports = router;
module.exports.createTicket = createTicket;
