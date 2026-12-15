const express = require('express');
const db = require('../db');
const { badRequest, notFound, toId, cleanText } = require('../lib/http');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logActivity } = require('../lib/activity');
const { SCREENS, readPermissions } = require('../lib/permissions');

// Roles: named sets of permissions that admins give to users per location.
const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const BASES = ['provider', 'user', 'viewer'];
const publicRole = (r) => ({ ...r, permissions: JSON.parse(r.permissions), built_in: !!r.built_in });

router.get('/', async (req, res) => {
  const rows = await db.all(`
    SELECT r.*, (SELECT COUNT(DISTINCT ul.user_id) FROM user_locations ul WHERE ul.role_id = r.id) AS user_count
    FROM roles r ORDER BY r.built_in DESC, r.name
  `);
  res.json({ roles: rows.map(publicRole), screens: SCREENS });
});

function readRole(body, existing) {
  const name = body.name === undefined && existing ? existing.name : cleanText(body.name, 'Name', 60);
  if (!name) throw badRequest('Name is required');
  const base = body.base === undefined && existing ? existing.base : body.base;
  if (!BASES.includes(base)) throw badRequest(`base must be one of: ${BASES.join(', ')}`);
  const permissions = body.permissions === undefined && existing ? JSON.parse(existing.permissions) : readPermissions(body.permissions);
  if (!permissions) throw badRequest('permissions must be a list');
  return { name, base, permissions };
}

router.post('/', async (req, res) => {
  const r = readRole(req.body || {});
  if (await db.get('SELECT id FROM roles WHERE LOWER(name) = LOWER(?)', r.name)) throw badRequest('A role with this name already exists');
  const id = await db.insert('INSERT INTO roles (name, base, permissions) VALUES (?, ?, ?)', r.name, r.base, JSON.stringify(r.permissions));
  await logActivity(req.user.id, 'create', 'role', id, null, { name: r.name });
  res.status(201).json(publicRole(await db.get('SELECT * FROM roles WHERE id = ?', id)));
});

router.put('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const existing = id && await db.get('SELECT * FROM roles WHERE id = ?', id);
  if (!existing) throw notFound('Role not found');
  const r = readRole(req.body || {}, existing);
  if (existing.built_in && r.name !== existing.name) throw badRequest('Built-in roles cannot be renamed');
  if (await db.get('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) AND id != ?', r.name, id)) throw badRequest('A role with this name already exists');
  await db.run('UPDATE roles SET name = ?, base = ?, permissions = ? WHERE id = ?', r.name, r.base, JSON.stringify(r.permissions), id);
  await syncUsersOfRole(id);
  await logActivity(req.user.id, 'update', 'role', id, null, { name: r.name });
  res.json(publicRole(await db.get('SELECT * FROM roles WHERE id = ?', id)));
});

router.delete('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const existing = id && await db.get('SELECT * FROM roles WHERE id = ?', id);
  if (!existing) throw notFound('Role not found');
  if (existing.built_in) throw badRequest('Built-in roles cannot be deleted');
  if (await db.get('SELECT 1 AS x FROM user_locations WHERE role_id = ?', id)) throw badRequest('This role is given to users: change their roles first');
  await db.run('DELETE FROM roles WHERE id = ?', id);
  await logActivity(req.user.id, 'delete', 'role', id, null, { name: existing.name });
  res.status(204).send();
});

/** Keeps users.role (the older single role) in step with the strongest base of a user's roles. */
async function syncUser(userId) {
  const u = await db.get('SELECT role, location_id FROM users WHERE id = ?', userId);
  if (!u || u.role === 'admin') return;
  const rows = await db.all('SELECT ul.location_id, r.base FROM user_locations ul JOIN roles r ON ul.role_id = r.id WHERE ul.user_id = ? ORDER BY ul.location_id', userId);
  if (!rows.length) return;
  const rank = { viewer: 1, user: 2, provider: 3 };
  const base = rows.reduce((best, r) => (rank[r.base] > rank[best] ? r.base : best), 'viewer');
  const home = rows.some((r) => r.location_id === u.location_id) ? u.location_id : rows[0].location_id;
  await db.run('UPDATE users SET role = ?, location_id = ? WHERE id = ?', base, home, userId);
}

async function syncUsersOfRole(roleId) {
  const users = await db.all('SELECT DISTINCT user_id FROM user_locations WHERE role_id = ?', roleId);
  for (const { user_id: uid } of users) {
    // eslint-disable-next-line no-await-in-loop
    await syncUser(uid);
  }
}

module.exports = router;
module.exports.syncUser = syncUser;
