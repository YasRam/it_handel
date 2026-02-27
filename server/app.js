const express = require('express');
const cors = require('cors');
const session = require('express-session');
const db = require('./db');

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'todo-dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, httpOnly: true, maxAge: 24 * 60 * 60 * 1000 },
}));

// In test mode: auto-login as admin
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'test' && !req.session?.user) {
    req.session = req.session || {};
    req.session.user = { id: 1, username: 'admin', role: 'admin' };
  }
  next();
});

const requireAuth = (req, res, next) => {
  if (!req.session?.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  next();
};

const requireRole = (...roles) => (req, res, next) => {
  if (!req.session?.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!roles.includes(req.session.user.role)) {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};

// Activity log - notifies users of relevant changes
function logActivity(userId, action, entityType, entityId, locationId, details = null) {
  try {
    db.prepare('INSERT INTO activity_log (user_id, action, entity_type, entity_id, location_id, details) VALUES (?, ?, ?, ?, ?, ?)').run(
      userId,
      action,
      entityType,
      entityId || null,
      locationId || null,
      details ? JSON.stringify(details) : null
    );
  } catch (e) {
    console.error('logActivity error:', e);
  }
}

// ============ AUTH ============
const crypto = require('crypto');
function hashPassword(pw) {
  return crypto.createHash('sha256').update(pw).digest('hex');
}

app.post('/api/login', (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }
    const user = db.prepare('SELECT id, username, password_hash, role, location_id FROM users WHERE username = ?').get(username);
    if (!user || user.password_hash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    const payload = { id: user.id, username: user.username, role: user.role, location_id: user.location_id };
    if (user.location_id) {
      const loc = db.prepare('SELECT id, name FROM locations WHERE id = ?').get(user.location_id);
      if (loc) payload.location = loc;
    }
    req.session.user = payload;
    res.json({ user: payload });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {});
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  if (!req.session?.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const u = db.prepare('SELECT id, username, role, location_id FROM users WHERE id = ?').get(req.session.user.id);
  if (!u) return res.status(401).json({ error: 'Not authenticated' });
  const payload = { id: u.id, username: u.username, role: u.role, location_id: u.location_id };
  if (u.location_id) {
    const loc = db.prepare('SELECT id, name FROM locations WHERE id = ?').get(u.location_id);
    if (loc) payload.location = loc;
  }
  res.json(payload);
});

// ============ USERS CRUD (admin only) ============
app.get('/api/users', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { location_id } = req.query;
    let users;
    if (location_id) {
      users = db.prepare(`
        SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
        FROM users u LEFT JOIN locations l ON u.location_id = l.id
        WHERE u.location_id = ?
        ORDER BY u.username
      `).all(location_id);
    } else {
      users = db.prepare(`
        SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
        FROM users u LEFT JOIN locations l ON u.location_id = l.id
        ORDER BY u.username
      `).all();
    }
    res.json(users.map((u) => ({ ...u, password_hash: undefined })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/users', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { username, password, role, location_id } = req.body;
    if (!username || !username.trim()) return res.status(400).json({ error: 'Username is required' });
    if (!password || !password.trim()) return res.status(400).json({ error: 'Password is required' });
    const validRoles = ['admin', 'user', 'provider', 'viewer'];
    const roleStr = role != null ? String(role).trim().toLowerCase() : '';
    const r = roleStr && validRoles.includes(roleStr) ? roleStr : 'user';
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(username.trim().toLowerCase());
    if (existing) return res.status(400).json({ error: 'Username already exists' });
    const lid = location_id ? parseInt(location_id, 10) : null;
    if (lid && !db.prepare('SELECT id FROM locations WHERE id = ?').get(lid)) {
      return res.status(400).json({ error: 'Invalid location' });
    }
    const result = db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run(
      username.trim(),
      hashPassword(password.trim()),
      r,
      lid || null
    );
    const created = db.prepare(`
      SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
      FROM users u LEFT JOIN locations l ON u.location_id = l.id
      WHERE u.id = ?
    `).get(result.lastInsertRowid);
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const u = db.prepare(`
      SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
      FROM users u LEFT JOIN locations l ON u.location_id = l.id
      WHERE u.id = ?
    `).get(req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    res.json(u);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/users/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const { username, password, location_id } = body;
    const role = body.role;
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'User not found' });
    const updates = [];
    const values = [];
    if (username !== undefined && String(username).trim()) {
      const dup = db.prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?').get(String(username).trim().toLowerCase(), id);
      if (dup) return res.status(400).json({ error: 'Username already exists' });
      updates.push('username = ?');
      values.push(String(username).trim());
    }
    if (password !== undefined && String(password).trim()) {
      updates.push('password_hash = ?');
      values.push(hashPassword(String(password).trim()));
    }
    const validRoles = ['admin', 'user', 'provider', 'viewer'];
    const roleStr = role != null && role !== '' ? String(role).trim().toLowerCase() : null;
    if (roleStr && validRoles.includes(roleStr)) {
      updates.push('role = ?');
      values.push(roleStr);
    }
    if (location_id !== undefined) {
      const lid = location_id ? parseInt(location_id, 10) : null;
      if (lid && !db.prepare('SELECT id FROM locations WHERE id = ?').get(lid)) {
        return res.status(400).json({ error: 'Invalid location' });
      }
      updates.push('location_id = ?');
      values.push(lid || null);
    }
    if (updates.length === 0) {
      const u = db.prepare(`
        SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
        FROM users u LEFT JOIN locations l ON u.location_id = l.id
        WHERE u.id = ?
      `).get(id);
      return res.json(u);
    }
    values.push(id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    const u = db.prepare(`
      SELECT u.id, u.username, u.role, u.location_id, u.created_at, l.name as location_name
      FROM users u LEFT JOIN locations l ON u.location_id = l.id
      WHERE u.id = ?
    `).get(id);
    res.json(u);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/users/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    if (parseInt(id, 10) === req.session.user.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    const result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
    if (result.changes === 0) return res.status(404).json({ error: 'User not found' });
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ LOCATIONS (admin creates) ============
app.get('/api/locations', requireAuth, (req, res) => {
  try {
    const locs = db.prepare('SELECT id, name, created_at FROM locations ORDER BY name').all();
    res.json(locs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/locations', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name is required' });
    const trimmed = name.trim();
    const existing = db.prepare('SELECT id FROM locations WHERE LOWER(name) = ?').get(trimmed.toLowerCase());
    if (existing) return res.status(400).json({ error: 'Location already exists' });
    const result = db.prepare('INSERT INTO locations (name) VALUES (?)').run(trimmed);
    const loc = db.prepare('SELECT * FROM locations WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(loc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/locations/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name is required' });
    const existing = db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Location not found' });
    const dup = db.prepare('SELECT id FROM locations WHERE LOWER(name) = ? AND id != ?').get(name.trim().toLowerCase(), id);
    if (dup) return res.status(400).json({ error: 'Location name already exists' });
    db.prepare('UPDATE locations SET name = ? WHERE id = ?').run(name.trim(), id);
    const loc = db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
    res.json(loc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/locations/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const placesWithDevices = db.prepare('SELECT COUNT(*) as c FROM devices d JOIN places p ON d.place_id = p.id WHERE p.location_id = ?').get(id);
    if (placesWithDevices?.c > 0) {
      return res.status(400).json({ error: 'Cannot delete location: some places have devices' });
    }
    db.prepare('DELETE FROM places WHERE location_id = ?').run(id);
    const result = db.prepare('DELETE FROM locations WHERE id = ?').run(id);
    if (result.changes === 0) return res.status(404).json({ error: 'Location not found' });
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ PLACES (admin or user of location) ============
const canAccessLocation = (req, locationId) => {
  if (req.session.user.role === 'admin') return true;
  const lid = parseInt(locationId, 10);
  return req.session.user.location_id === lid;
};

app.get('/api/places', requireAuth, (req, res) => {
  try {
    let { location_id } = req.query;
    if (req.session.user.role === 'admin' && !location_id) {
      const places = db.prepare('SELECT id, location_id, name, created_at FROM places ORDER BY location_id, name').all();
      return res.json(places);
    }
    if (!location_id && req.session.user.role === 'provider' && req.session.user.location_id) {
      location_id = req.session.user.location_id;
    }
    if (!location_id) return res.status(400).json({ error: 'location_id is required' });
    if (!canAccessLocation(req, location_id)) {
      return res.status(403).json({ error: 'Access denied to this location' });
    }
    const places = db.prepare('SELECT id, location_id, name, created_at FROM places WHERE location_id = ? ORDER BY name').all(location_id);
    res.json(places);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/places', requireAuth, (req, res) => {
  try {
    const { location_id, name } = req.body;
    if (!location_id || !name || !name.trim()) return res.status(400).json({ error: 'Location and name are required' });
    const lid = parseInt(location_id, 10);
    if (!canAccessLocation(req, lid)) return res.status(403).json({ error: 'Access denied to this location' });
    const loc = db.prepare('SELECT id FROM locations WHERE id = ?').get(lid);
    if (!loc) return res.status(404).json({ error: 'Location not found' });
    const existing = db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ?').get(lid, name.trim().toLowerCase());
    if (existing) return res.status(400).json({ error: 'Place already exists in this location' });
    const result = db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)').run(lid, name.trim());
    const place = db.prepare('SELECT * FROM places WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(place);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/places/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { name } = req.body;
    const place = db.prepare('SELECT * FROM places WHERE id = ?').get(id);
    if (!place) return res.status(404).json({ error: 'Place not found' });
    if (!canAccessLocation(req, place.location_id)) return res.status(403).json({ error: 'Access denied' });
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name is required' });
    const dup = db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = ? AND id != ?').get(place.location_id, name.trim().toLowerCase(), id);
    if (dup) return res.status(400).json({ error: 'Place name already exists in this location' });
    db.prepare('UPDATE places SET name = ? WHERE id = ?').run(name.trim(), id);
    const updated = db.prepare('SELECT * FROM places WHERE id = ?').get(id);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/places/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const place = db.prepare('SELECT * FROM places WHERE id = ?').get(id);
    if (!place) return res.status(404).json({ error: 'Place not found' });
    if (!canAccessLocation(req, place.location_id)) return res.status(403).json({ error: 'Access denied' });
    const deviceCount = db.prepare('SELECT COUNT(*) as c FROM devices WHERE place_id = ?').get(id);
    if (deviceCount?.c > 0) {
      return res.status(400).json({ error: 'Cannot delete place: it has devices. Move or remove devices first.' });
    }
    db.prepare('DELETE FROM places WHERE id = ?').run(id);
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ ACTIVITY LOG (notifications / progress) ============
// Admin: filter by location_id and optional duration (since) - duration filter only in activity log
app.get('/api/activity', requireAuth, (req, res) => {
  try {
    const { location_id, limit = 50, since } = req.query;
    const lim = parseInt(limit, 10) || 50;
    let rows;
    const baseSelect = `SELECT a.*, u.username, u.role as user_role, l.name as location_name FROM activity_log a LEFT JOIN users u ON a.user_id = u.id LEFT JOIN locations l ON a.location_id = l.id`;
    if (req.session.user.role === 'admin') {
      let sql = baseSelect;
      const params = [];
      const conditions = [];
      if (location_id) {
        conditions.push('a.location_id = ?');
        params.push(parseInt(location_id, 10));
      }
      if (since) {
        const days = parseInt(since, 10);
        if (days > 0) {
          conditions.push("a.created_at >= datetime('now', ?)");
          params.push('-' + days + ' days');
        }
      }
      if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
      sql += ' ORDER BY a.created_at DESC LIMIT ?';
      params.push(lim);
      rows = db.prepare(sql).all(...params);
    } else {
      rows = [];
    }
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get todos - visibility by role: admin=all+filter, provider=location+requests, user/viewer=location only
const todoSelect = 't.id, t.text, t.status, t.type, t.location_id, t.created_by, t.created_at, t.started_at, t.completed_at, l.name as location_name, u.username as created_by_name, u.role as created_by_role';
app.get('/api/todos', requireAuth, (req, res) => {
  try {
    const { location_id } = req.query;
    const role = req.session.user.role;
    let todos;
    const base = `SELECT ${todoSelect} FROM todos t LEFT JOIN locations l ON t.location_id = l.id LEFT JOIN users u ON t.created_by = u.id`;
    if (role === 'admin') {
      if (location_id) {
        todos = db.prepare(`${base} WHERE t.location_id = ? ORDER BY t.id`).all(parseInt(location_id, 10));
      } else {
        todos = db.prepare(`${base} ORDER BY t.id`).all();
      }
    } else if (role === 'provider') {
      const lid = req.session.user.location_id;
      if (lid) {
        todos = db.prepare(`${base} WHERE (t.type = 'user' AND t.location_id = ?) OR t.type = 'request' ORDER BY t.id`).all(lid);
      } else {
        todos = db.prepare(`${base} WHERE t.type = 'request' ORDER BY t.id`).all();
      }
    } else if (role === 'user' && req.session.user.location_id) {
      todos = db.prepare(`${base} WHERE (t.type = 'user' AND t.location_id = ?) OR (t.type = 'request' AND t.created_by = ?) ORDER BY t.id`).all(req.session.user.location_id, req.session.user.id);
    } else if (role === 'viewer' && req.session.user.location_id) {
      todos = db.prepare(`${base} WHERE t.type = 'user' AND t.location_id = ? ORDER BY t.id`).all(req.session.user.location_id);
    } else {
      todos = [];
    }
    res.json(todos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// User's request tasks (for toast/notification when status changes)
app.get('/api/todos/my-requests', requireAuth, (req, res) => {
  try {
    if (req.session.user.role !== 'user') return res.json([]);
    const todos = db.prepare(`SELECT ${todoSelect} FROM todos t LEFT JOIN locations l ON t.location_id = l.id LEFT JOIN users u ON t.created_by = u.id WHERE t.type = 'request' AND t.created_by = ? ORDER BY t.id`).all(req.session.user.id);
    res.json(todos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Pending request count (for provider notification badge)
app.get('/api/todos/pending-requests-count', requireAuth, (req, res) => {
  try {
    if (req.session.user.role !== 'admin' && req.session.user.role !== 'provider') return res.json({ count: 0 });
    const row = db.prepare("SELECT COUNT(*) as c FROM todos WHERE type = 'request' AND status != 'done'").get();
    res.json({ count: row?.c || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create todo - viewer cannot create
app.post('/api/todos', requireAuth, (req, res) => {
  try {
    if (req.session.user.role === 'viewer') return res.status(403).json({ error: 'Viewer cannot add tasks' });
    const { text, location_id, type } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: 'Text is required' });
    const taskType = type === 'request' ? 'request' : 'user';
    let lid = location_id ? parseInt(location_id, 10) : null;
    if (req.session.user.role === 'admin') {
      lid = lid || null;
    } else if (req.session.user.role === 'provider') {
      lid = lid || req.session.user.location_id || null;
      if (!lid) return res.status(400).json({ error: 'Provider must have a location assigned to create tasks' });
    } else {
      lid = req.session.user.location_id;
      if (!lid) return res.status(400).json({ error: 'No location assigned' });
    }
    if (lid && !db.prepare('SELECT id FROM locations WHERE id = ?').get(lid)) return res.status(400).json({ error: 'Invalid location' });
    const result = db.prepare('INSERT INTO todos (text, status, type, location_id, created_by) VALUES (?, ?, ?, ?, ?)').run(
      text.trim(), 'task', taskType, lid, req.session.user.id
    );
    const todo = db.prepare(`SELECT ${todoSelect} FROM todos t LEFT JOIN locations l ON t.location_id = l.id LEFT JOIN users u ON t.created_by = u.id WHERE t.id = ?`).get(result.lastInsertRowid);
    logActivity(req.session.user.id, 'create', 'todo', todo.id, lid, { text: todo.text, type: taskType });
    res.status(201).json(todo);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update todo status - viewer cannot update; provider can update request tasks
app.patch('/api/todos/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const role = req.session.user.role;
    if (role === 'viewer') return res.status(403).json({ error: 'Viewer cannot update tasks' });
    const todo = db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    if (!todo) return res.status(404).json({ error: 'Todo not found' });
    if (role === 'admin' || role === 'provider') {
      if (todo.type === 'request') { /* can update */ }
      else if (todo.location_id !== req.session.user.location_id && role === 'provider') return res.status(403).json({ error: 'Access denied' });
    } else {
      if (todo.type === 'request') return res.status(403).json({ error: 'Only manager can update request tasks' });
      if (todo.location_id !== req.session.user.location_id) return res.status(403).json({ error: 'Access denied' });
    }
    const validStatuses = ['task', 'in_progress', 'done'];
    if (!status || !validStatuses.includes(status)) return res.status(400).json({ error: 'Valid status is required' });
    let updates = 'status = ?';
    const params = [status];
    if (status === 'in_progress' && !todo.started_at) {
      updates += ', started_at = CURRENT_TIMESTAMP';
    } else if (status === 'done' && !todo.completed_at) {
      updates += ', completed_at = CURRENT_TIMESTAMP';
    }
    params.push(id);
    db.prepare(`UPDATE todos SET ${updates} WHERE id = ?`).run(...params);
    const updated = db.prepare(`SELECT ${todoSelect} FROM todos t LEFT JOIN locations l ON t.location_id = l.id LEFT JOIN users u ON t.created_by = u.id WHERE t.id = ?`).get(id);
    logActivity(req.session.user.id, 'update', 'todo', id, todo.location_id, { status });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete todo - viewer cannot delete
app.delete('/api/todos/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const role = req.session.user.role;
    if (role === 'viewer') return res.status(403).json({ error: 'Viewer cannot delete tasks' });
    const todo = db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    if (!todo) return res.status(404).json({ error: 'Todo not found' });
    if (role === 'admin' || role === 'provider') {
      if (todo.type === 'request') { /* can delete */ }
      else if (todo.location_id !== req.session.user.location_id && role === 'provider') return res.status(403).json({ error: 'Access denied' });
    } else {
      if (todo.type === 'request') return res.status(403).json({ error: 'Only manager can delete request tasks' });
      if (todo.location_id !== req.session.user.location_id) return res.status(403).json({ error: 'Access denied' });
    }
    db.prepare('DELETE FROM todos WHERE id = ?').run(id);
    logActivity(req.session.user.id, 'delete', 'todo', id, todo.location_id);
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ DEVICE TYPES CRUD (GET for all; create/update/delete admin+provider only) ============
app.get('/api/device-types', requireAuth, (req, res) => {
  try {
    const types = db.prepare('SELECT id, name FROM device_types ORDER BY name').all();
    res.json(types);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/device-types', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    const trimmed = name.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM device_types WHERE LOWER(name) = ?').get(trimmed);
    if (existing) {
      return res.status(400).json({ error: 'Device type already exists' });
    }
    const result = db.prepare('INSERT INTO device_types (name) VALUES (?)').run(trimmed);
    const type = db.prepare('SELECT * FROM device_types WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(type);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/device-types/:id', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  try {
    const { id } = req.params;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    const trimmed = name.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM device_types WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Device type not found' });
    }
    const duplicate = db.prepare('SELECT id FROM device_types WHERE LOWER(name) = ? AND id != ?').get(trimmed, id);
    if (duplicate) {
      return res.status(400).json({ error: 'Device type already exists' });
    }
    db.prepare('UPDATE device_types SET name = ? WHERE id = ?').run(trimmed, id);
    const type = db.prepare('SELECT * FROM device_types WHERE id = ?').get(id);
    res.json(type);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/device-types/:id', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  try {
    const { id } = req.params;
    const result = db.prepare('DELETE FROM device_types WHERE id = ?').run(id);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Device type not found' });
    }
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ DEVICES CRUD ============
const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];

const deviceListFields = 'd.id, d.type, d.model, d.serial_number, d.user, d.status, d.location, d.purchase_date, d.notes, d.place_id, d.technical_condition, d.reason_for_decommissioning, d.decommissioning_date, d.created_at';
const deviceWithPlace = `
  SELECT ${deviceListFields}, p.name as place_name, p.location_id, l.name as location_name
  FROM devices d
  LEFT JOIN places p ON d.place_id = p.id
  LEFT JOIN locations l ON p.location_id = l.id
`;

app.get('/api/devices', requireAuth, (req, res) => {
  try {
    const { location_id, place_id } = req.query;
    let devices;
    if (req.session.user.role === 'admin') {
      if (location_id) {
        devices = db.prepare(`${deviceWithPlace} WHERE p.location_id = ? ORDER BY d.id`).all(location_id);
      } else {
        devices = db.prepare(`${deviceWithPlace} ORDER BY d.id`).all();
      }
    } else if (req.session.user.location_id) {
      if (place_id) {
        devices = db.prepare(`${deviceWithPlace} WHERE p.location_id = ? AND d.place_id = ? ORDER BY d.id`).all(req.session.user.location_id, place_id);
      } else {
        devices = db.prepare(`${deviceWithPlace} WHERE p.location_id = ? ORDER BY d.id`).all(req.session.user.location_id);
      }
    } else {
      devices = [];
    }
    res.json(devices);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const canAccessDevice = (req, device) => {
  if (req.session.user.role === 'admin') return true;
  if (!device.place_id) return false;
  const place = db.prepare('SELECT location_id FROM places WHERE id = ?').get(device.place_id);
  return place && place.location_id === req.session.user.location_id;
};

app.get('/api/devices/:id', requireAuth, (req, res) => {
  try {
    const device = db.prepare(`
      SELECT d.*, p.name as place_name, p.location_id, l.name as location_name
      FROM devices d LEFT JOIN places p ON d.place_id = p.id LEFT JOIN locations l ON p.location_id = l.id
      WHERE d.id = ?
    `).get(req.params.id);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessDevice(req, device)) return res.status(403).json({ error: 'Access denied' });
    res.json(device);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/devices', requireAuth, (req, res) => {
  try {
    const { type, model, serial_number, user, status, location, purchase_date, notes, place_id } = req.body;
    if (!type || !type.trim()) return res.status(400).json({ error: 'Type is required' });
    const deviceStatus = status && DEVICE_STATUSES.includes(status) ? status : 'active';
    let placeId = place_id ? parseInt(place_id, 10) : null;
    if (placeId) {
      const place = db.prepare('SELECT * FROM places WHERE id = ?').get(placeId);
      if (!place) return res.status(400).json({ error: 'Invalid place' });
      if (!canAccessLocation(req, place.location_id)) return res.status(403).json({ error: 'Access denied to this place' });
    } else if (req.session.user.role !== 'admin') {
      return res.status(400).json({ error: 'Place is required' });
    }

    const result = db.prepare(`
      INSERT INTO devices (type, model, serial_number, user, status, location, purchase_date, notes, place_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      type.trim(),
      model?.trim() || null,
      serial_number?.trim() || null,
      user?.trim() || null,
      deviceStatus,
      location?.trim() || null,
      purchase_date?.trim() || null,
      notes?.trim() || null,
      placeId
    );

    const device = db.prepare(`${deviceWithPlace} WHERE d.id = ?`).get(result.lastInsertRowid);
    const locId = device.location_id || null;
    logActivity(req.session.user.id, 'create', 'device', device.id, locId, { type: device.type });
    res.status(201).json(device);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/devices/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { type, model, serial_number, user, status, location, purchase_date, notes, place_id } = req.body;
    const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessDevice(req, existing)) return res.status(403).json({ error: 'Access denied' });
    const t = type !== undefined ? type : existing.type;
    if (!t || !String(t).trim()) return res.status(400).json({ error: 'Type is required' });

    let placeId = place_id !== undefined ? (place_id ? parseInt(place_id, 10) : null) : existing.place_id;
    if (placeId) {
      const place = db.prepare('SELECT * FROM places WHERE id = ?').get(placeId);
      if (!place) return res.status(400).json({ error: 'Invalid place' });
      if (!canAccessLocation(req, place.location_id)) return res.status(403).json({ error: 'Access denied to this place' });
    }

    db.prepare(`
      UPDATE devices SET type = ?, model = ?, serial_number = ?, user = ?, status = ?,
        location = ?, purchase_date = ?, notes = ?, place_id = ? WHERE id = ?
    `).run(
      String(t).trim(),
      model !== undefined ? (model?.trim() || null) : existing.model,
      serial_number !== undefined ? (serial_number?.trim() || null) : existing.serial_number,
      user !== undefined ? (user?.trim() || null) : existing.user,
      status && DEVICE_STATUSES.includes(status) ? status : existing.status,
      location !== undefined ? (location?.trim() || null) : existing.location,
      purchase_date !== undefined ? (purchase_date?.trim() || null) : existing.purchase_date,
      notes !== undefined ? (notes?.trim() || null) : existing.notes,
      placeId,
      id
    );

    const device = db.prepare(`${deviceWithPlace} WHERE d.id = ?`).get(id);
    const locId = device.location_id || null;
    logActivity(req.session.user.id, 'update', 'device', id, locId);
    res.json(device);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/devices/:id/status', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!status || !DEVICE_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${DEVICE_STATUSES.join(', ')}` });
    }
    const device = db.prepare('SELECT d.*, p.location_id FROM devices d LEFT JOIN places p ON d.place_id = p.id WHERE d.id = ?').get(id);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessDevice(req, device)) return res.status(403).json({ error: 'Access denied' });
    db.prepare('UPDATE devices SET status = ? WHERE id = ?').run(status, id);
    const updated = db.prepare(`${deviceWithPlace} WHERE d.id = ?`).get(id);
    const locId = device.location_id || null;
    logActivity(req.session.user.id, 'update', 'device', id, locId, { status });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/devices/:id/place', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { place_id } = req.body;
    if (!place_id) return res.status(400).json({ error: 'place_id is required' });
    const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessDevice(req, device)) return res.status(403).json({ error: 'Access denied' });
    const newPlace = db.prepare('SELECT * FROM places WHERE id = ?').get(parseInt(place_id, 10));
    if (!newPlace) return res.status(400).json({ error: 'Place not found' });
    const oldPlace = device.place_id ? db.prepare('SELECT * FROM places WHERE id = ?').get(device.place_id) : null;
    const oldLocId = oldPlace?.location_id;
    if (req.session.user.role === 'admin') {
      // Admin can move between locations
    } else if (newPlace.location_id !== req.session.user.location_id) {
      return res.status(403).json({ error: 'Cannot move device to a place outside your location' });
    }
    db.prepare('UPDATE devices SET place_id = ? WHERE id = ?').run(newPlace.id, id);
    const updated = db.prepare(`${deviceWithPlace} WHERE d.id = ?`).get(id);
    const newLocName = db.prepare('SELECT name FROM locations WHERE id = ?').get(newPlace.location_id)?.name;
    const oldLocName = oldLocId ? db.prepare('SELECT name FROM locations WHERE id = ?').get(oldLocId)?.name : null;
    logActivity(req.session.user.id, 'move', 'device', id, newPlace.location_id, {
      from_location: oldLocName,
      to_location: newLocName,
      to_place: newPlace.name,
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/devices/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const device = db.prepare('SELECT d.*, p.location_id FROM devices d LEFT JOIN places p ON d.place_id = p.id WHERE d.id = ?').get(id);
    const result = db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    if (result.changes === 0) return res.status(404).json({ error: 'Device not found' });
    if (device) logActivity(req.session.user.id, 'delete', 'device', id, device.location_id);
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: direct decommission (moves device to decommissioned_devices table)
app.patch('/api/devices/:id/decommission', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const { technical_condition, reason_for_decommissioning, decommissioning_date } = req.body;

    const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Device not found' });
    const place = existing.place_id ? db.prepare('SELECT location_id FROM places WHERE id = ?').get(existing.place_id) : null;
    const deviceLocId = place?.location_id || null;

    db.prepare(`
      INSERT INTO decommissioned_devices (original_device_id, location_id, type, model, serial_number, user, status, location, purchase_date, notes, technical_condition, reason_for_decommissioning, decommissioning_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      existing.id,
      deviceLocId,
      existing.type,
      existing.model,
      existing.serial_number,
      existing.user,
      'decommissioned',
      existing.location,
      existing.purchase_date,
      existing.notes,
      technical_condition?.toString().trim() || null,
      reason_for_decommissioning?.toString().trim() || null,
      decommissioning_date?.toString().trim() || null
    );

    db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    logActivity(req.session.user.id, 'decommission', 'device', id, deviceLocId);
    const moved = db.prepare('SELECT * FROM decommissioned_devices WHERE original_device_id = ?').get(id);
    res.json(moved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Decommission requests (user requests, admin approves)
app.post('/api/decommission-requests', requireAuth, (req, res) => {
  try {
    const { device_id, technical_condition, reason_for_decommissioning, decommissioning_date } = req.body;
    if (!device_id) {
      return res.status(400).json({ error: 'Device ID is required' });
    }
    const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(device_id);
    if (!device) {
      return res.status(404).json({ error: 'Device not found' });
    }
    const existing = db.prepare('SELECT id FROM decommission_requests WHERE device_id = ? AND status = ?').get(device_id, 'pending');
    if (existing) {
      return res.status(400).json({ error: 'Decommission request already pending for this device' });
    }

    const result = db.prepare(`
      INSERT INTO decommission_requests (device_id, requested_by, technical_condition, reason_for_decommissioning, decommissioning_date, status)
      VALUES (?, ?, ?, ?, ?, 'pending')
    `).run(
      device_id,
      req.session.user.id,
      technical_condition?.toString().trim() || null,
      reason_for_decommissioning?.toString().trim() || null,
      decommissioning_date?.toString().trim() || null
    );

    const reqRec = db.prepare('SELECT * FROM decommission_requests WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(reqRec);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/decommission-requests', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  try {
    const requests = db.prepare(`
      SELECT dr.*, d.type, d.model, d.serial_number, u.username as requested_by_name
      FROM decommission_requests dr
      JOIN devices d ON dr.device_id = d.id
      JOIN users u ON dr.requested_by = u.id
      WHERE dr.status = 'pending'
      ORDER BY dr.created_at DESC
    `).all();
    res.json(requests);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/decommission-requests/:id/approve', requireAuth, requireRole('admin', 'provider'), (req, res) => {
  try {
    const { id } = req.params;
    const rec = db.prepare('SELECT * FROM decommission_requests WHERE id = ? AND status = ?').get(id, 'pending');
    if (!rec) {
      return res.status(404).json({ error: 'Request not found or already processed' });
    }

    const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(rec.device_id);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    const place = device.place_id ? db.prepare('SELECT location_id FROM places WHERE id = ?').get(device.place_id) : null;
    const deviceLocId = place?.location_id || null;

    db.prepare(`
      INSERT INTO decommissioned_devices (original_device_id, location_id, type, model, serial_number, user, status, location, purchase_date, notes, technical_condition, reason_for_decommissioning, decommissioning_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      device.id,
      deviceLocId,
      device.type,
      device.model,
      device.serial_number,
      device.user,
      'decommissioned',
      device.location,
      device.purchase_date,
      device.notes,
      rec.technical_condition,
      rec.reason_for_decommissioning,
      rec.decommissioning_date
    );

    db.prepare('DELETE FROM devices WHERE id = ?').run(device.id);
    logActivity(req.session.user.id, 'decommission', 'device', device.id, deviceLocId);
    db.prepare('UPDATE decommission_requests SET status = ? WHERE id = ?').run('approved', id);

    const moved = db.prepare('SELECT * FROM decommissioned_devices WHERE original_device_id = ? ORDER BY id DESC LIMIT 1').get(device.id);
    res.json({ request: { ...rec, status: 'approved' }, device: moved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/decommissioned-devices', requireAuth, (req, res) => {
  try {
    const { location_id } = req.query;
    let devices;
    if (req.session.user.role === 'admin') {
      if (location_id) {
        devices = db.prepare('SELECT dd.*, l.name as location_name FROM decommissioned_devices dd LEFT JOIN locations l ON dd.location_id = l.id WHERE dd.location_id = ? ORDER BY dd.decommissioned_at DESC').all(location_id);
      } else {
        devices = db.prepare('SELECT dd.*, l.name as location_name FROM decommissioned_devices dd LEFT JOIN locations l ON dd.location_id = l.id ORDER BY dd.decommissioned_at DESC').all();
      }
    } else if (req.session.user.location_id) {
      devices = db.prepare('SELECT dd.*, l.name as location_name FROM decommissioned_devices dd LEFT JOIN locations l ON dd.location_id = l.id WHERE dd.location_id = ? ORDER BY dd.decommissioned_at DESC').all(req.session.user.location_id);
    } else {
      devices = [];
    }
    res.json(devices);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk import devices
app.post('/api/devices/bulk', requireAuth, (req, res) => {
  try {
    const { devices } = req.body;
    if (!Array.isArray(devices) || devices.length === 0) {
      return res.status(400).json({ error: 'Devices array is required' });
    }
    let defaultPlaceId = null;
    if (req.session.user.location_id && req.session.user.role !== 'admin') {
      const firstPlace = db.prepare('SELECT id FROM places WHERE location_id = ? ORDER BY id LIMIT 1').get(req.session.user.location_id);
      defaultPlaceId = firstPlace?.id || null;
    }
    const insert = db.prepare(`
      INSERT INTO devices (type, model, serial_number, user, status, location, purchase_date, notes, place_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const created = [];
    for (const d of devices) {
      const type = d.type?.toString().trim();
      if (!type) continue;
      const status = d.status && DEVICE_STATUSES.includes(d.status) ? d.status : 'active';
      let placeId = d.place_id ? parseInt(d.place_id, 10) : null;
      if (!placeId && req.session.user.role !== 'admin' && req.session.user.location_id) {
        const locName = d.location?.toString().trim();
        if (locName) {
          const place = db.prepare('SELECT id FROM places WHERE location_id = ? AND LOWER(name) = LOWER(?) LIMIT 1').get(req.session.user.location_id, locName);
          placeId = place?.id || defaultPlaceId;
        } else {
          placeId = defaultPlaceId;
        }
      }
      const result = insert.run(
        type,
        d.model?.toString().trim() || null,
        d.serial_number?.toString().trim() || null,
        d.user?.toString().trim() || null,
        status,
        d.location?.toString().trim() || null,
        d.purchase_date?.toString().trim() || null,
        d.notes?.toString().trim() || null,
        placeId
      );
      const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(result.lastInsertRowid);
      created.push(device);
    }
    res.status(201).json({ created: created.length, devices: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = app;
