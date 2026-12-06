const express = require('express');
const db = require('../db');
const { wrap, badRequest, notFound, toId, optionalId } = require('../lib/http');
const { hashPasswordAsync, validatePasswordStrength } = require('../lib/passwords');
const { requireAuth, requireRole, ROLES } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const userSelect = `
  SELECT u.id, u.username, u.email, u.role, u.location_id, u.created_at, l.name AS location_name
  FROM users u LEFT JOIN locations l ON u.location_id = l.id
`;
const getUser = async (id) => await db.get(`${userSelect} WHERE u.id = ?`, id);
const adminCount = async () => (await db.get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'")).c;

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

/** Optional e-mail for ticket notifications and e-mail replies. Empty clears it. */
async function parseEmail(email, exceptId = 0) {
  if (email === undefined) return undefined;
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  if (e.length > 200 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(e)) throw badRequest('Invalid e-mail address');
  if (await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?', e, exceptId)) throw badRequest('E-mail already in use');
  return e;
}

async function assertLocationExists(lid) {
  if (lid && !await db.get('SELECT id FROM locations WHERE id = ?', lid)) {
    throw badRequest('Invalid location');
  }
}

router.get('/', async (req, res) => {
  const lid = toId(req.query.location_id);
  const users = lid
    ? await db.all(`${userSelect} WHERE u.location_id = ? ORDER BY u.username`, lid)
    : await db.all(`${userSelect} ORDER BY u.username`);
  res.json(users);
});

router.post('/', wrap(async (req, res) => {
  const { username, password, role, location_id, email } = req.body || {};
  const name = parseUsername(username);
  const mail = await parseEmail(email);
  if (!password || !String(password).trim()) throw badRequest('Password is required');
  const pwError = validatePasswordStrength(password);
  if (pwError) throw badRequest(pwError);
  const r = parseRole(role) || 'user';
  const lid = optionalId(location_id, 'location');
  await assertLocationExists(lid);
  if (await db.get('SELECT id FROM users WHERE LOWER(username) = ?', name.toLowerCase())) {
    throw badRequest('Username already exists');
  }
  const hash = await hashPasswordAsync(password);
  const id = await db.insert('INSERT INTO users (username, password_hash, role, location_id, email) VALUES (?, ?, ?, ?, ?)', name, hash, r, lid, mail ?? null);
  res.status(201).json(await getUser(id));
}));

router.get('/:id', async (req, res) => {
  const u = await getUser(toId(req.params.id));
  if (!u) throw notFound('User not found');
  res.json(u);
});

router.patch('/:id', wrap(async (req, res) => {
  const id = toId(req.params.id);
  const existing = id && await db.get('SELECT * FROM users WHERE id = ?', id);
  if (!existing) throw notFound('User not found');
  const { username, password, location_id, role, email } = req.body || {};
  const updates = [];
  const values = [];
  const mail = await parseEmail(email, id);
  if (mail !== undefined) {
    updates.push('email = ?');
    values.push(mail);
  }

  if (username !== undefined && String(username).trim()) {
    const name = parseUsername(username);
    if (await db.get('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?', name.toLowerCase(), id)) {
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
    if (existing.role === 'admin' && await adminCount() <= 1) throw badRequest('Cannot remove the last admin');
    updates.push('role = ?');
    values.push(newRole);
  }
  if (location_id !== undefined) {
    const lid = optionalId(location_id, 'location');
    await assertLocationExists(lid);
    updates.push('location_id = ?');
    values.push(lid);
  }
  if (updates.length) {
    await db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, ...values, id);
  }
  res.json(await getUser(id));
}));

router.delete('/:id', async (req, res) => {
  const id = toId(req.params.id);
  if (id === req.user.id) throw badRequest('Cannot delete your own account');
  const existing = id && await db.get('SELECT role FROM users WHERE id = ?', id);
  if (!existing) throw notFound('User not found');
  if (existing.role === 'admin' && await adminCount() <= 1) throw badRequest('Cannot delete the last admin');
  await db.run('DELETE FROM users WHERE id = ?', id);
  res.status(204).send();
});

module.exports = router;
