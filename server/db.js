const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const config = require('./config');
const { hashPassword } = require('./lib/passwords');

if (config.dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
}

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

// ---------- helpers ----------
const tableExists = (name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

const columnsOf = (table) =>
  db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

function addColumnIfMissing(table, column, definition) {
  if (!columnsOf(table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const DEVICES_SCHEMA = `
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
  place_id INTEGER REFERENCES places(id),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
`;

// ---------- migrations ----------
// Each migration runs once, inside a transaction, and bumps PRAGMA user_version.
// Errors are NOT swallowed: a failed migration rolls back and stops the server.
// To change the schema later, append a new function to this array.
const migrations = [
  // 1: baseline. Brings both fresh and legacy (pre-versioning) databases to the same schema.
  function baseline() {
    db.exec(`
      CREATE TABLE IF NOT EXISTS locations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        location_id INTEGER REFERENCES locations(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS places (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        location_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(location_id, name),
        FOREIGN KEY (location_id) REFERENCES locations(id)
      );
      CREATE TABLE IF NOT EXISTS todos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'task',
        type TEXT NOT NULL DEFAULT 'user',
        location_id INTEGER REFERENCES locations(id),
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        started_at DATETIME,
        completed_at DATETIME
      );
      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER,
        location_id INTEGER REFERENCES locations(id),
        details TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS device_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS decommissioned_devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        original_device_id INTEGER,
        location_id INTEGER REFERENCES locations(id),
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
      );
      CREATE TABLE IF NOT EXISTS decommission_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL,
        requested_by INTEGER NOT NULL,
        technical_condition TEXT,
        reason_for_decommissioning TEXT,
        decommissioning_date TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Legacy devices table had a `name` column and no `user` column: rebuild it.
    if (tableExists('devices')) {
      const cols = columnsOf('devices');
      if (cols.includes('name') || !cols.includes('user')) {
        db.exec(`CREATE TABLE devices_new (${DEVICES_SCHEMA})`);
        db.exec(`INSERT INTO devices_new (id, type, model, serial_number, status, location, purchase_date, notes, created_at)
                 SELECT id, type, model, serial_number, status, location, purchase_date, notes, created_at FROM devices`);
        db.exec('DROP TABLE devices');
        db.exec('ALTER TABLE devices_new RENAME TO devices');
      }
    } else {
      db.exec(`CREATE TABLE devices (${DEVICES_SCHEMA})`);
    }

    // Columns added over time in older versions of the app.
    addColumnIfMissing('devices', 'technical_condition', 'TEXT');
    addColumnIfMissing('devices', 'reason_for_decommissioning', 'TEXT');
    addColumnIfMissing('devices', 'decommissioning_date', 'TEXT');
    addColumnIfMissing('devices', 'place_id', 'INTEGER REFERENCES places(id)');
    addColumnIfMissing('todos', 'location_id', 'INTEGER REFERENCES locations(id)');
    addColumnIfMissing('todos', 'type', "TEXT NOT NULL DEFAULT 'user'");
    addColumnIfMissing('todos', 'created_by', 'INTEGER REFERENCES users(id)');
    addColumnIfMissing('todos', 'started_at', 'DATETIME');
    addColumnIfMissing('todos', 'completed_at', 'DATETIME');
    addColumnIfMissing('decommissioned_devices', 'location_id', 'INTEGER REFERENCES locations(id)');
    addColumnIfMissing('users', 'location_id', 'INTEGER REFERENCES locations(id)');

    const firstLoc = db.prepare('SELECT id FROM locations ORDER BY id LIMIT 1').get();
    if (firstLoc) {
      db.prepare('UPDATE todos SET location_id = ? WHERE location_id IS NULL').run(firstLoc.id);
    }
  },

  // 2: indexes for the queries the API runs most.
  function indexes() {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_devices_place ON devices(place_id);
      CREATE INDEX IF NOT EXISTS idx_places_location ON places(location_id);
      CREATE INDEX IF NOT EXISTS idx_todos_location ON todos(location_id);
      CREATE INDEX IF NOT EXISTS idx_todos_type_creator ON todos(type, created_by);
      CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
      CREATE INDEX IF NOT EXISTS idx_decom_req_device ON decommission_requests(device_id, status);
      CREATE INDEX IF NOT EXISTS idx_decom_devices_location ON decommissioned_devices(location_id);
    `);
  },
];

function runMigrations() {
  const current = db.pragma('user_version', { simple: true });
  migrations.slice(current).forEach((migrate, i) => {
    const version = current + i + 1;
    db.transaction(() => {
      migrate();
      db.pragma(`user_version = ${version}`);
    })();
  });
}

// ---------- seed ----------
function seed() {
  db.transaction(() => {
    if (db.prepare('SELECT COUNT(*) AS c FROM device_types').get().c === 0) {
      const insert = db.prepare('INSERT INTO device_types (name) VALUES (?)');
      ['laptop', 'phone', 'tablet', 'monitor', 'other'].forEach((n) => insert.run(n));
    }

    if (db.prepare('SELECT COUNT(*) AS c FROM locations').get().c === 0) {
      const { lastInsertRowid } = db.prepare('INSERT INTO locations (name) VALUES (?)').run('Main Office');
      db.prepare('INSERT INTO places (location_id, name) VALUES (?, ?)').run(lastInsertRowid, 'Floor 1');
    }

    const hasUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0;
    const mainOffice = db.prepare('SELECT id FROM locations WHERE name = ?').get('Main Office');
    const locId = mainOffice ? mainOffice.id : null;
    const insertUser = db.prepare(
      'INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)'
    );

    if (config.seedDemoUsers) {
      // Local development / tests only. Never enabled in production by default.
      const demo = [
        ['admin', 'admin123', 'admin', null],
        ['user', 'user123', 'user', locId],
        ['provider', 'provider123', 'provider', locId],
        ['viewer', 'viewer123', 'viewer', locId],
      ];
      if (!hasUsers) demo.forEach(([u, p, r, l]) => insertUser.run(u, hashPassword(p), r, l));
    } else if (!hasUsers) {
      // Production first run: create one admin with a password from env, or a random one shown once.
      const password = config.initialAdminPassword || crypto.randomBytes(12).toString('base64url');
      insertUser.run('admin', hashPassword(password), 'admin', null);
      if (!config.initialAdminPassword) {
        console.log(`[setup] Created user "admin" with password: ${password}  (change it after first login)`);
      }
    }
  })();
}

/** In production, warn loudly if any account still uses a well-known demo password. */
function warnAboutDemoPasswords() {
  if (!config.isProduction) return;
  const bcrypt = require('bcryptjs');
  const legacy = (pw) => crypto.createHash('sha256').update(pw).digest('hex');
  const demo = { admin: 'admin123', user: 'user123', provider: 'provider123', viewer: 'viewer123' };
  for (const [username, pw] of Object.entries(demo)) {
    const row = db.prepare('SELECT password_hash FROM users WHERE username = ?').get(username);
    if (!row) continue;
    const weak = row.password_hash === legacy(pw)
      || (row.password_hash.startsWith('$2') && bcrypt.compareSync(pw, row.password_hash));
    if (weak) console.warn(`[security] User "${username}" still uses the demo password. Change it now.`);
  }
}

runMigrations();
seed();
warnAboutDemoPasswords();

module.exports = db;
module.exports.hashPassword = hashPassword;
