const express = require('express');
const db = require('../db');
const { badRequest, forbidden, notFound, toId, optionalId, cleanText } = require('../lib/http');
const { logActivity } = require('../lib/activity');
const { requireAuth, requireWriter } = require('../middleware/auth');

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
  if (!user.location_id || todo.location_id !== user.location_id) throw forbidden();
}

// Visibility: admin = all (+filter), provider = own location + all requests,
// user = own location + own requests, viewer = own location only.
router.get('/', async (req, res) => {
  const { role, location_id: myLoc, id: myId } = req.user;
  let todos = [];
  if (role === 'admin') {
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

router.get('/my-requests', async (req, res) => {
  if (req.user.role !== 'user') return res.json([]);
  res.json(await db.all(`${todoSelect} WHERE t.type = 'request' AND t.created_by = ? ORDER BY t.id`, req.user.id));
});

router.get('/pending-requests-count', async (req, res) => {
  if (!['admin', 'provider'].includes(req.user.role)) return res.json({ count: 0 });
  const { c } = await db.get("SELECT COUNT(*) AS c FROM todos WHERE type = 'request' AND status != 'done'");
  res.json({ count: c });
});

router.post('/', requireWriter, async (req, res) => {
  const { role, location_id: myLoc, id: myId } = req.user;
  const text = cleanText(req.body?.text, 'Text', 1000);
  if (!text) throw badRequest('Text is required');
  const type = req.body?.type === 'request' ? 'request' : 'user';
  let lid = optionalId(req.body?.location_id, 'location');

  if (role === 'provider') {
    lid = lid || myLoc;
    if (!lid) throw badRequest('Provider must have a location assigned to create tasks');
    if (lid !== myLoc) throw forbidden('Cannot create tasks for another location');
  } else if (role === 'user') {
    lid = myLoc;
    if (!lid) throw badRequest('No location assigned');
  }
  if (lid && !await db.get('SELECT id FROM locations WHERE id = ?', lid)) throw badRequest('Invalid location');

  const lastInsertRowid = await db.insert('INSERT INTO todos (text, status, type, location_id, created_by) VALUES (?, ?, ?, ?, ?)', text, 'task', type, lid, myId);
  await logActivity(myId, 'create', 'todo', lastInsertRowid, lid, { text, type });
  res.status(201).json(await getTodo(lastInsertRowid));
});

router.patch('/:id', async (req, res) => {
  if (req.user.role === 'viewer') throw forbidden('Viewer cannot update tasks');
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
  if (req.user.role === 'viewer') throw forbidden('Viewer cannot delete tasks');
  const id = toId(req.params.id);
  const todo = id && await db.get('SELECT * FROM todos WHERE id = ?', id);
  if (!todo) throw notFound('Todo not found');
  assertCanModify(req.user, todo);
  await db.run('DELETE FROM todos WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'todo', id, todo.location_id);
  res.status(204).send();
});

module.exports = router;
