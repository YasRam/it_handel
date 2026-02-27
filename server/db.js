const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

const dbPath = process.env.NODE_ENV === 'test'
  ? ':memory:'
  : path.join(__dirname, 'todos.db');
const db = new Database(dbPath);

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    location_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS places (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(location_id, name),
    FOREIGN KEY (location_id) REFERENCES locations(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'task',
    type TEXT NOT NULL DEFAULT 'user',
    location_id INTEGER,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    completed_at DATETIME,
    FOREIGN KEY (location_id) REFERENCES locations(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    location_id INTEGER,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (location_id) REFERENCES locations(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS device_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    model TEXT,
    serial_number TEXT,
    user TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    location TEXT,
    purchase_date TEXT,
    notes TEXT,
    technical_condition TEXT,
    reason_for_decommissioning TEXT,
    decommissioning_date TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Migrate old devices table (name -> removed, add user) if needed
try {
  const cols = db.prepare('PRAGMA table_info(devices)').all();
  const hasName = cols.some((c) => c.name === 'name');
  const hasUser = cols.some((c) => c.name === 'user');
  if (hasName || !hasUser) {
    db.exec(`
      CREATE TABLE devices_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        model TEXT,
        serial_number TEXT,
        user TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        location TEXT,
        purchase_date TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.exec(`INSERT INTO devices_new (id, type, model, serial_number, user, status, location, purchase_date, notes, created_at)
      SELECT id, type, model, serial_number, NULL, status, location, purchase_date, notes, created_at FROM devices`);
    db.exec('DROP TABLE devices');
    db.exec('ALTER TABLE devices_new RENAME TO devices');
  }
} catch (e) {
  // Ignore if table doesn't exist yet
}

// Add decommissioning columns if missing
try {
  const cols = db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name);
  if (!cols.includes('technical_condition')) {
    db.exec('ALTER TABLE devices ADD COLUMN technical_condition TEXT');
  }
  if (!cols.includes('reason_for_decommissioning')) {
    db.exec('ALTER TABLE devices ADD COLUMN reason_for_decommissioning TEXT');
  }
  if (!cols.includes('decommissioning_date')) {
    db.exec('ALTER TABLE devices ADD COLUMN decommissioning_date TEXT');
  }
  if (!cols.includes('place_id')) {
    db.exec('ALTER TABLE devices ADD COLUMN place_id INTEGER REFERENCES places(id)');
  }
} catch (e) {
  // Ignore
}

// Add location_id, type, created_by, started_at, completed_at to todos if missing
try {
  const todoCols = db.prepare('PRAGMA table_info(todos)').all().map((c) => c.name);
  if (!todoCols.includes('location_id')) {
    db.exec('ALTER TABLE todos ADD COLUMN location_id INTEGER REFERENCES locations(id)');
  }
  if (!todoCols.includes('type')) {
    db.exec('ALTER TABLE todos ADD COLUMN type TEXT NOT NULL DEFAULT \'user\'');
  }
  if (!todoCols.includes('created_by')) {
    db.exec('ALTER TABLE todos ADD COLUMN created_by INTEGER REFERENCES users(id)');
  }
  if (!todoCols.includes('started_at')) {
    db.exec('ALTER TABLE todos ADD COLUMN started_at DATETIME');
  }
  if (!todoCols.includes('completed_at')) {
    db.exec('ALTER TABLE todos ADD COLUMN completed_at DATETIME');
  }
  const firstLoc = db.prepare('SELECT id FROM locations ORDER BY id LIMIT 1').get();
  if (firstLoc) {
    db.prepare('UPDATE todos SET location_id = ? WHERE location_id IS NULL').run(firstLoc.id);
  }
} catch (e) {
  // Ignore
}

// Add location_id to decommissioned_devices if missing
try {
  const decCols = db.prepare('PRAGMA table_info(decommissioned_devices)').all().map((c) => c.name);
  if (!decCols.includes('location_id')) {
    db.exec('ALTER TABLE decommissioned_devices ADD COLUMN location_id INTEGER REFERENCES locations(id)');
  }
} catch (e) {
  // Ignore
}

// Decommissioned devices (moved from devices when decommissioned)
db.exec(`
  CREATE TABLE IF NOT EXISTS decommissioned_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_device_id INTEGER,
    location_id INTEGER,
    type TEXT NOT NULL,
    model TEXT,
    serial_number TEXT,
    user TEXT,
    status TEXT,
    location TEXT,
    purchase_date TEXT,
    notes TEXT,
    technical_condition TEXT,
    reason_for_decommissioning TEXT,
    decommissioning_date TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    decommissioned_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Decommission requests (user requests, admin approves)
db.exec(`
  CREATE TABLE IF NOT EXISTS decommission_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL,
    requested_by INTEGER NOT NULL,
    technical_condition TEXT,
    reason_for_decommissioning TEXT,
    decommissioning_date TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Insert default device types if empty
const typeCount = db.prepare('SELECT COUNT(*) as c FROM device_types').get();
if (typeCount.c === 0) {
  const defaults = ['laptop', 'phone', 'tablet', 'monitor', 'other'];
  const insert = db.prepare('INSERT INTO device_types (name) VALUES (?)');
  defaults.forEach((name) => insert.run(name));
}

// Add location_id to users if missing
try {
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('location_id')) {
    db.exec('ALTER TABLE users ADD COLUMN location_id INTEGER REFERENCES locations(id)');
  }
} catch (e) {
  // Ignore
}

// Insert default location and place if empty
const locCount = db.prepare('SELECT COUNT(*) as c FROM locations').get();
if (locCount.c === 0) {
  db.prepare('INSERT INTO locations (name) VALUES (?)').run('Main Office');
  const locId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office').id;
  db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)').run(locId, 'Floor 1');
}

// Insert default users if empty (admin/admin123, user/user123, provider/provider123, viewer/viewer123)
const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get();
if (userCount.c === 0) {
  const locId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office')?.id;
  db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)').run('admin', hashPassword('admin123'), 'admin');
  db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run('user', hashPassword('user123'), 'user', locId || null);
  db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run('provider', hashPassword('provider123'), 'provider', locId || null);
  db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run('viewer', hashPassword('viewer123'), 'viewer', locId || null);
} else {
  // Add provider and viewer if they don't exist (migration for existing DBs)
  const locId = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office')?.id;
  if (!db.prepare('SELECT id FROM users WHERE username = ?').get('provider')) {
    db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run('provider', hashPassword('provider123'), 'provider', locId || null);
  }
  if (!db.prepare('SELECT id FROM users WHERE username = ?').get('viewer')) {
    db.prepare('INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)').run('viewer', hashPassword('viewer123'), 'viewer', locId || null);
  }
}

module.exports = db;
module.exports.hashPassword = hashPassword;
