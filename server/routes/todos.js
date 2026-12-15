const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { logActivity } = require('../lib/activity');
const { requireAuth, requireWriter } = require('../middleware/auth');
const { canAccessLocation } = require('../lib/access');
const { locationsWith, inList } = require('../lib/permissions');
const { notify } = require('../lib/notify');

const router = express.Router();
router.use(requireAuth);

const STATUSES = ['task', 'in_progress', 'done'];
const todoSelect = `
  SELECT t.id, t.text, t.status, t.type, t.location_id, t.created_by, t.created_at, t.started_at, t.completed_at,
         l.name AS location_name, u.username AS created_by_name, u.role AS created_by_role
  FROM todos t LEFT JOIN locations l ON t.location_id = l.id LEFT JOIN users u ON t.created_by = u.id
`;
const getTodo = async (id) => await db.get(`${todoSelect} WHERE t.id = ?`, id);

/**
 * Who may change (move/delete) a todo:
 * - admin: everything
 * - provider: request tasks (the helpdesk queue, any location) + user tasks of own location
 * - user: user tasks of own location only (request tasks are handled by providers)
 */
function assertCanModify(user, todo) {
  if (user.role === 'admin') return;
  if (todo.type === 'request') {
    if (user.role === 'provider') return;
    throw forbidden('Only manager can update request tasks');
  }
  if (!todo.location_id || !canAccessLocation(user, todo.location_id)) throw forbidden();
}

// Visibility: admin = all (+filter), provider = own location + all requests,
// user = own location + own requests, viewer = own location only.
router.get('/', async (req, res) => {
  const { role, location_id: myLoc, id: myId } = req.user;
  let todos = [];
  const custom = role !== 'admin' && Object.keys(req.user.access?.byLocation || {}).length > 1;
  if (custom) {
    // Several locations: the tasks of every location where the user may see tasks, plus their own requests.
    const f = inList('t.location_id', locationsWith(req.user, 'todos.view'));
    todos = await db.all(`${todoSelect} WHERE (t.type = 'user' AND ${f.sql}) OR (t.type = 'request' AND t.created_by = ?) ORDER BY t.id`, ...f.params, myId);
  } else if (role === 'admin') {
    const lid = toId(req.query.location_id);
    todos = lid
      ? await db.all(`${todoSelect} WHERE t.location_id = ? ORDER BY t.id`, lid)
      : await db.all(`${todoSelect} ORDER BY t.id`);
  } else if (role === 'provider') {
    todos = myLoc
      ? await db.all(`${todoSelect} WHERE (t.type = 'user' AND t.location_id = ?) OR t.type = 'request' ORDER BY t.id`, myLoc)
      : await db.all(`${todoSelect} WHERE t.type = 'request' ORDER BY t.id`);
  } else if (role === 'user' && myLoc) {
    todos = await db.all(`${todoSelect} WHERE (t.type = 'user' AND t.location_id = ?) OR (t.type = 'request' AND t.created_by = ?) ORDER BY t.id`, myLoc, myId);
  } else if (role === 'viewer' && myLoc) {
    todos = await db.all(`${todoSelect} WHERE t.type = 'user' AND t.location_id = ? ORDER BY t.id`, myLoc);
  }
  res.json(todos);
});

router.post('/', requireWriter, async (req, res) => {
  const { role, location_id: myLoc, id: myId } = req.user;
  const text = cleanText(req.body?.text, 'Text', 1000);
  if (!text) throw badRequest('Text is required');
  // Requests to the support team are tickets now (/api/tickets); tasks here are internal to-dos.
  if (req.body?.type === 'request') throw badRequest('Requests are tickets now: open a ticket instead');
  const type = 'user';
  let lid = optionalId(req.body?.location_id, 'location');

  if (role !== 'admin') {
    lid = lid || locationsWith(req.user, 'todos.create')[0] || myLoc;
    if (!lid) throw badRequest('No location assigned');
    if (!canAccessLocation(req.user, lid)) throw forbidden('Cannot create tasks for another location');
  }
  if (lid && !await db.get('SELECT id FROM locations WHERE id = ?', lid)) throw badRequest('Invalid location');

  const lastInsertRowid = await db.insert('INSERT INTO todos (text, status, type, location_id, created_by) VALUES (?, ?, ?, ?, ?)', text, 'task', type, lid, myId);
  await logActivity(myId, 'create', 'todo', lastInsertRowid, lid, { text, type });
  if (lid) await notify.task(lid, { id: lastInsertRowid, text, by: myId });
  res.status(201).json(await getTodo(lastInsertRowid));
});

router.patch('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const todo = id && await db.get('SELECT * FROM todos WHERE id = ?', id);
  if (!todo) throw notFound('Todo not found');
  assertCanModify(req.user, todo);
  const { status } = req.body || {};
  if (!STATUSES.includes(status)) throw badRequest('Valid status is required');

  let sql = 'UPDATE todos SET status = ?';
  if (status === 'in_progress' && !todo.started_at) sql += ', started_at = now()';
  if (status === 'done' && !todo.completed_at) sql += ', completed_at = now()';
  await db.run(`${sql} WHERE id = ?`, status, id);
  await logActivity(req.user.id, 'update', 'todo', id, todo.location_id, { status });
  res.json(await getTodo(id));
});

router.delete('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const todo = id && await db.get('SELECT * FROM todos WHERE id = ?', id);
  if (!todo) throw notFound('Todo not found');
  assertCanModify(req.user, todo);
  await db.run('DELETE FROM todos WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'todo', id, todo.location_id);
  res.status(204).send();
});

module.exports = router;
