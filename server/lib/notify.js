const db = require('../db');
const { ALL } = require('./permissions');

/**
 * In-app notifications (the bell) for things other than ticket updates: new tasks, requests and
 * their decisions. Each one also goes out as a browser push when the person turned that on.
 */
let pushSender = null;
/** lib/push.js registers itself here so notify does not depend on it (push is optional). */
const setPushSender = (fn) => { pushSender = fn; };

async function send(userIds, kind, data = {}, actorId = null) {
  const ids = [...new Set(userIds.filter((id) => id && id !== actorId))];
  for (const uid of ids) {
    // eslint-disable-next-line no-await-in-loop
    await db.run('INSERT INTO notifications (user_id, actor_id, kind, data) VALUES (?, ?, ?, ?)', uid, actorId, kind, JSON.stringify(data));
  }
  await pushTo(ids, kind, data);
  return ids;
}

/** Browser push to these users, if push is set up; never throws. */
async function pushTo(ids, kind, data) {
  if (!pushSender || !ids.length) return;
  try {
    await pushSender(ids, kind, data);
  } catch (e) {
    console.error('Push failed:', e.message);
  }
}

/** Active users who may do `perm` in a location: admins, plus anyone whose role there allows it. */
async function usersWith(perm, locationId) {
  if (!ALL.includes(perm)) return [];
  const admins = await db.all("SELECT id FROM users WHERE role = 'admin' AND active");
  const byRole = await db.all(`
    SELECT ul.user_id AS id, r.permissions FROM user_locations ul
    JOIN roles r ON ul.role_id = r.id JOIN users u ON u.id = ul.user_id
    WHERE ul.location_id = ? AND u.active
  `, locationId);
  // Accounts without per-location roles: their built-in role in their own location.
  const legacy = await db.all(`
    SELECT u.id, r.permissions FROM users u JOIN roles r ON r.name = u.role
    WHERE u.active AND u.location_id = ? AND u.role != 'admin'
      AND NOT EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id)
  `, locationId);
  return [
    ...admins.map((u) => u.id),
    ...[...byRole, ...legacy].filter((u) => JSON.parse(u.permissions).includes(perm)).map((u) => u.id),
  ];
}

const notify = {
  /** A new request: everyone who may approve it there. */
  approvers: async (locationId, { kind, id, title, by }) => send(await usersWith('requests.approve', locationId), 'request_new', { request_kind: kind, id, title }, by),
  /** Tell one person (e.g. the requester) about a decision. */
  user: async (userId, { kind, id, title }, actorId = null) => send([userId], kind, { id, title }, actorId),
  /** A new task: everyone who sees tasks in that location. */
  task: async (locationId, { id, text, by }) => send(await usersWith('todos.view', locationId), 'task_new', { id, text }, by),
};

module.exports = { notify, send, usersWith, setPushSender, pushTo };
