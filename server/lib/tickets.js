const db = require('../db');
const { can, locationsWith, inList } = require('./permissions');
const mailer = require('./mailer');
const { pushTo: sendPushToUsers } = require('./notify');

/**
 * Helpdesk rules shared by the ticket routes and the background jobs.
 *
 * Roles:
 *  - admin, provider: support staff ("technicians"). They see every ticket, can be assigned,
 *    change any field, write internal notes and see them.
 *  - user: opens tickets for their own location, sees the ones they requested or watch,
 *    replies, confirms the fix (closes), reopens and rates.
 *  - viewer: reads the tickets of their location (never internal notes).
 */
const TYPES = ['incident', 'service_request', 'problem', 'change'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const STATUSES = ['new', 'open', 'in_progress', 'pending', 'resolved', 'closed'];
const OPEN_STATUSES = ['new', 'open', 'in_progress', 'pending'];
const CATEGORIES = ['hardware', 'software', 'network', 'printer', 'account', 'email', 'access', 'maintenance', 'other'];
const SOURCES = ['portal', 'staff', 'email', 'recurring'];
const AUTO_CLOSE_DAYS = 7;
const REOPEN_DAYS = 30;

// Support staff: admins, and roles allowed to manage tickets (rows from the users table: providers).
const isStaff = (user) => user?.role === 'admin' || (user?.access ? can(user, 'tickets.manage') : user?.role === 'provider');
// Read-only: may see tickets but not open or reply.
const isReadOnly = (user) => (user?.access ? !can(user, 'tickets.create') && !isStaff(user) : user?.role === 'viewer');
// Locations where the user sees every ticket (not just their own).
const viewAllIn = (user) => (user?.access ? locationsWith(user, 'tickets.view') : (user?.role === 'viewer' && user.location_id ? [user.location_id] : []));
const ticketNumber = (id) => `TK-${String(id).padStart(5, '0')}`;

// Overdue: open, not paused, and past the response target (no reply yet) or the resolve target.
const OVERDUE_SQL = `(t.status IN ('new', 'open', 'in_progress') AND t.paused_at IS NULL AND (
  (t.first_response_at IS NULL AND t.due_response_at < now()) OR t.due_resolve_at < now()))`;

const ticketSelect = `
  SELECT t.*, ${OVERDUE_SQL} AS is_overdue,
         l.name AS location_name, rq.username AS requester_name, a.username AS assignee_name,
         tm.name AS team_name, d.type AS device_type, d.label AS device_label, d.serial_number AS device_serial,
         d.place_id AS device_place_id, pt.title AS parent_title, pt.type AS parent_type,
         ap.username AS approved_by_name
  FROM tickets t
  LEFT JOIN locations l ON t.location_id = l.id
  LEFT JOIN users rq ON t.requester_id = rq.id
  LEFT JOIN users a ON t.assignee_id = a.id
  LEFT JOIN teams tm ON t.team_id = tm.id
  LEFT JOIN devices d ON t.device_id = d.id
  LEFT JOIN tickets pt ON t.parent_id = pt.id
  LEFT JOIN users ap ON t.approved_by = ap.id
`;

const getTicket = (id) => db.get(`${ticketSelect} WHERE t.id = ?`, id);

/** SQL condition (and params) limiting a ticket list to what the user may see. */
function visibilityFilter(user) {
  if (isStaff(user)) return { sql: 'TRUE', params: [] };
  const loc = inList('t.location_id', viewAllIn(user) || []);
  return {
    sql: `(${loc.sql} OR t.requester_id = ? OR EXISTS (SELECT 1 FROM ticket_watchers w WHERE w.ticket_id = t.id AND w.user_id = ?))`,
    params: [...loc.params, user.id, user.id],
  };
}

async function canView(user, ticket) {
  if (!ticket) return false;
  if (isStaff(user)) return true;
  if ((viewAllIn(user) || []).includes(ticket.location_id)) return true;
  if (ticket.requester_id === user.id) return true;
  return !!await db.get('SELECT 1 AS x FROM ticket_watchers WHERE ticket_id = ? AND user_id = ?', ticket.id, user.id);
}

/** Requester or a watching user (not a viewer) may reply, attach, close, reopen and rate. */
const isParticipant = async (user, ticket) => !isReadOnly(user) && (
  ticket.requester_id === user.id
  || !!await db.get('SELECT 1 AS x FROM ticket_watchers WHERE ticket_id = ? AND user_id = ?', ticket.id, user.id));

// ---------- SLA ----------
/**
 * Due times = created + target + time spent "pending" (waiting on the requester or parts stops the clock).
 * Recomputed whenever the priority changes or a pause ends.
 */
async function applySla(ticketId) {
  await db.run(`
    UPDATE tickets t SET
      due_response_at = t.created_at + make_interval(secs => s.response_minutes * 60 + t.paused_seconds),
      due_resolve_at = t.created_at + make_interval(secs => s.resolve_minutes * 60 + t.paused_seconds)
    FROM sla_policies s WHERE s.priority = t.priority AND t.id = ?`, ticketId);
}

// ---------- history ----------
async function recordEvent(ticketId, actorId, field, oldValue, newValue) {
  const str = (v) => (v === undefined || v === null ? null : String(v));
  await db.run('INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)',
    ticketId, actorId ?? null, field, str(oldValue), str(newValue));
}

// ---------- notifications ----------
/** Staff who should hear about a new or unassigned ticket: its team, else staff of its location, else admins. */
async function triageRecipients(ticket) {
  if (ticket.team_id) {
    const rows = await db.all('SELECT user_id AS id FROM team_members WHERE team_id = ?', ticket.team_id);
    if (rows.length) return rows.map((r) => r.id);
  }
  const rows = await db.all(`SELECT id FROM users WHERE role = 'admin' OR (role = 'provider' AND (location_id = ? OR location_id IS NULL))`,
    ticket.location_id);
  return rows.map((r) => r.id);
}

/** Everyone following a ticket: requester, assignee, watchers. With staffOnly, only support staff. */
async function followers(ticket, { staffOnly = false } = {}) {
  const rows = await db.all(`
    SELECT u.id, u.role FROM users u WHERE u.id = ? OR u.id = ?
      OR u.id IN (SELECT user_id FROM ticket_watchers WHERE ticket_id = ?)`,
  ticket.requester_id, ticket.assignee_id, ticket.id);
  return rows.filter((u) => !staffOnly || isStaff(u)).map((u) => u.id);
}

/**
 * Stores an in-app notification for each user (never the actor) and e-mails those with an address
 * when e-mail is configured. data holds values for the translated message (title, status...).
 */
async function notify(userIds, ticket, kind, actorId, data = {}) {
  const ids = [...new Set(userIds.filter((id) => id && id !== actorId))];
  if (!ids.length) return;
  const payload = { number: ticketNumber(ticket.id), title: ticket.title, ...data };
  for (const uid of ids) {
    // eslint-disable-next-line no-await-in-loop
    await db.run('INSERT INTO notifications (user_id, ticket_id, actor_id, kind, data) VALUES (?, ?, ?, ?, ?)',
      uid, ticket.id, actorId ?? null, kind, JSON.stringify(payload));
  }
  await sendPushToUsers(ids, kind, { ...payload, ticket_id: ticket.id }).catch((err) => console.error('[push]', err.message));
  if (mailer.enabled()) {
    const users = await db.all(`SELECT id, email FROM users WHERE email IS NOT NULL AND id IN (${ids.map(() => '?').join(',')})`, ...ids);
    users.forEach((u) => mailer.sendTicketMail(u.email, kind, payload).catch((err) => console.error('[mail]', err.message)));
  }
}

module.exports = {
  TYPES, PRIORITIES, STATUSES, OPEN_STATUSES, CATEGORIES, SOURCES, AUTO_CLOSE_DAYS, REOPEN_DAYS, OVERDUE_SQL,
  isStaff, isReadOnly, ticketNumber, ticketSelect, getTicket, visibilityFilter, canView, isParticipant,
  applySla, recordEvent, triageRecipients, followers, notify,
};
