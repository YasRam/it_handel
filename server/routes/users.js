const express = require('express');
const db = require('../db');
const { wrap, badRequest, notFound, toId, optionalId } = require('../lib/http');
const { hashPasswordAsync, validatePasswordStrength } = require('../lib/passwords');
const { requireAuth, requireRole, ROLES } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const userSelect = `
  SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name AS location_name
  FROM users u LEFT JOIN locations l ON u.location_id = l.id
`;
const getUser = (id) => db.prepare(`${userSelect} WHERE u.id = ?`).get(id);
const adminCount = () => db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;

function parseRole(role) {
  if (role === undefined || role === null || role === '') return null;
  const r = String(role).trim().toLowerCase();
  if (!ROLES.includes(r)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  return r;
}

function parseUsername(username) {
  const u = String(username || '').trim();
  if (!u) throw badRequest('Username is required');
  if (u.length > 50) throw badRequest('Username must be at most 50 characters');
  return u;
}

function assertLocationExists(lid) {
  if (lid && !db.prepare('SELECT id FROM locations WHERE id = ?').get(lid)) {
    throw badRequest('Invalid location');
  }
}

router.get('/', (req, res) => {
  const lid = toId(req.query.location_id);
  const users = lid
    ? db.prepare(`${userSelect} WHERE u.location_id = ? ORDER BY u.username`).all(lid)
    : db.prepare(`${userSelect} ORDER BY u.username`).all();
  res.json(users);
});

router.post('/', wrap(async (req, res) => {
  const { username, password, role, location_id } = req.body || {};
  const name = parseUsername(username);
  if (!password || !String(password).trim()) throw badRequest('Password is required');
  const pwError = validatePasswordStrength(password);
  if (pwError) throw badRequest(pwError);
  const r = parseRole(role) || 'user';
  const lid = optionalId(location_id, 'location');
  assertLocationExists(lid);
  if (db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(name.toLowerCase())) {
    throw badRequest('Username already exists');
  }
  const hash = await hashPasswordAsync(password);
  const result = db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)')
    .run(name, hash, r, lid);
  res.status(201).json(getUser(result.lastInsertRowid));
}));

router.get('/:id', (req, res) => {
  const u = getUser(toId(req.params.id));
  if (!u) throw notFound('User not found');
  res.json(u);
});

router.patch('/:id', wrap(async (req, res) => {
  const id = toId(req.params.id);
  const existing = id && db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) throw notFound('User not found');
  const { username, password, location_id, role } = req.body || {};
  const updates = [];
  const values = [];

  if (username !== undefined && String(username).trim()) {
    const name = parseUsername(username);
    if (db.prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?').get(name.toLowerCase(), id)) {
      throw badRequest('Username already exists');
    }
    updates.push('username = ?');
    values.push(name);
  }
  if (password !== undefined && String(password).trim()) {
    const pwError = validatePasswordStrength(password);
    if (pwError) throw badRequest(pwError);
    updates.push('password_hash = ?');
    values.push(await hashPasswordAsync(password));
  }
  const newRole = parseRole(role);
  if (newRole && newRole !== existing.role) {
    if (existing.id === req.user.id) throw badRequest('You cannot change your own role');
    if (existing.role === 'admin' && adminCount() <= 1) throw badRequest('Cannot remove the last admin');
    updates.push('role = ?');
    values.push(newRole);
  }
  if (location_id !== undefined) {
    const lid = optionalId(location_id, 'location');
    assertLocationExists(lid);
    updates.push('location_id = ?');
    values.push(lid);
  }
  if (updates.length) {
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values, id);
  }
  res.json(getUser(id));
}));

router.delete('/:id', (req, res) => {
  const id = toId(req.params.id);
  if (id === req.user.id) throw badRequest('Cannot delete your own account');
  const existing = id && db.prepare('SELECT role FROM users WHERE id = ?').get(id);
  if (!existing) throw notFound('User not found');
  if (existing.role === 'admin' && adminCount() <= 1) throw badRequest('Cannot delete the last admin');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.status(204).send();
});

module.exports = router;
