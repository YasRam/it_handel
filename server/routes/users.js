const express = require('express');
const db = require('../db');
const { wrap, badRequest, notFound, toId, optionalId } = require('../lib/http');
const { hashPasswordAsync, validatePasswordStrength } = require('../lib/passwords');
const { requireAuth, requireRole, ROLES } = require('../middleware/auth');
const { endUserSessions } = require('../lib/accounts');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const userSelect = `
  SELECT u.id, u.username, u.email, u.role, u.location_id, u.created_at, l.name AS location_name,
         u.full_name, u.phone, u.department, u.active, u.must_change_password, u.last_login_at,
         (u.locked_until IS NOT NULL AND u.locked_until > now()) AS locked,
         (SELECT string_agg(t.name, ', ' ORDER BY t.name) FROM team_members tm
            JOIN teams t ON t.id = tm.team_id WHERE tm.user_id = u.id) AS teams
  FROM users u LEFT JOIN locations l ON u.location_id = l.id
`;
const getUser = async (id) => await db.get(`${userSelect} WHERE u.id = ?`, id);
const adminCount = async () => (await db.get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'")).c;
const activeAdminCount = async () => (await db.get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active")).c;

/** Optional free-text profile field (full name, phone, department). Empty clears it. */
function parseText(value, label, max) {
  if (value === undefined) return undefined;
  const v = String(value || '').trim();
  if (v.length > max) throw badRequest(`${label} must be at most ${max} characters`);
  return v || null;
}
const parseProfile = (body) => ({
  full_name: parseText(body.full_name, 'Full name', 100),
  phone: parseText(body.phone, 'Phone', 30),
  department: parseText(body.department, 'Department', 100),
});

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
  const profile = parseProfile(req.body || {});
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
  // The admin chose this password, so the new user must replace it at first login.
  const id = await db.insert(`INSERT INTO users (username, password_hash, role, location_id, email,
                                full_name, phone, department, must_change_password)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
  name, hash, r, lid, mail ?? null, profile.full_name ?? null, profile.phone ?? null, profile.department ?? null);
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
  const { username, password, location_id, role, email, active, unlock } = req.body || {};
  const updates = [];
  const values = [];
  let endSessions = false;
  for (const [column, value] of Object.entries(parseProfile(req.body || {}))) {
    if (value !== undefined) {
      updates.push(`${column} = ?`);
      values.push(value);
    }
  }
  if (active !== undefined && !!active !== existing.active) {
    if (!active) {
      if (existing.id === req.user.id) throw badRequest('You cannot disable your own account');
      if (existing.role === 'admin' && await activeAdminCount() <= 1) throw badRequest('Cannot disable the last admin');
      endSessions = true;
    }
    updates.push('active = ?');
    values.push(!!active);
  }
  if (unlock) updates.push('failed_logins = 0', 'locked_until = NULL');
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
    if (existing.id !== req.user.id) {
      // Admin reset someone else's password: they must pick their own and are signed out.
      updates.push('must_change_password = TRUE', 'failed_logins = 0', 'locked_until = NULL');
      endSessions = true;
    }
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
  if (endSessions) await endUserSessions(id);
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
