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

  // 3: floor maps. A map is the drawing of one place (floor/area); devices get a position on it,
  //    a category (main / dependent / network), specs, links to the devices they depend on,
  //    an internet source, and detachable components kept in a per-location inventory.
  function floorMaps() {
    addColumnIfMissing('device_types', 'category', "TEXT NOT NULL DEFAULT 'other'");
    addColumnIfMissing('device_types', 'icon', 'TEXT');
    addColumnIfMissing('devices', 'label', 'TEXT');
    addColumnIfMissing('devices', 'map_x', 'REAL');
    addColumnIfMissing('devices', 'map_y', 'REAL');
    addColumnIfMissing('devices', 'net_type', 'TEXT');
    addColumnIfMissing('devices', 'net_via_id', 'INTEGER REFERENCES devices(id)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS floor_maps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        place_id INTEGER NOT NULL UNIQUE REFERENCES places(id),
        name TEXT NOT NULL,
        floor TEXT,
        image_file TEXT NOT NULL,
        image_width INTEGER NOT NULL,
        image_height INTEGER NOT NULL,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS floor_map_access (
        map_id INTEGER NOT NULL REFERENCES floor_maps(id),
        user_id INTEGER NOT NULL REFERENCES users(id),
        permission TEXT NOT NULL CHECK (permission IN ('none', 'view', 'edit')),
        PRIMARY KEY (map_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS device_specs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL REFERENCES devices(id),
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS device_links (
        child_id INTEGER NOT NULL REFERENCES devices(id),
        parent_id INTEGER NOT NULL REFERENCES devices(id),
        PRIMARY KEY (child_id, parent_id),
        CHECK (child_id != parent_id)
      );
      CREATE TABLE IF NOT EXISTS components (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        location_id INTEGER NOT NULL REFERENCES locations(id),
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'internal' CHECK (kind IN ('internal', 'external')),
        spec TEXT,
        serial_number TEXT,
        device_id INTEGER REFERENCES devices(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_specs_device ON device_specs(device_id);
      CREATE INDEX IF NOT EXISTS idx_links_parent ON device_links(parent_id);
      CREATE INDEX IF NOT EXISTS idx_components_location ON components(location_id);
      CREATE INDEX IF NOT EXISTS idx_components_device ON components(device_id);
      CREATE INDEX IF NOT EXISTS idx_devices_net_via ON devices(net_via_id);

      -- Clean up related rows whatever code path removes a device (delete, decommission, ...).
      CREATE TRIGGER IF NOT EXISTS trg_device_deleted AFTER DELETE ON devices BEGIN
        DELETE FROM device_specs WHERE device_id = OLD.id;
        DELETE FROM device_links WHERE child_id = OLD.id OR parent_id = OLD.id;
        UPDATE components SET device_id = NULL WHERE device_id = OLD.id;
        UPDATE devices SET net_via_id = NULL WHERE net_via_id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_place_deleted AFTER DELETE ON places BEGIN
        DELETE FROM floor_map_access WHERE map_id IN (SELECT id FROM floor_maps WHERE place_id = OLD.id);
        DELETE FROM floor_maps WHERE place_id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_user_deleted AFTER DELETE ON users BEGIN
        DELETE FROM floor_map_access WHERE user_id = OLD.id;
      END;
    `);

    // Categories decide what a device can have: main devices get specs and components,
    // dependent devices link to main/network devices, network devices are internet sources.
    const types = [
      ['pc', 'main'], ['laptop', 'main'], ['server', 'main'],
      ['printer', 'dependent'], ['printer & scanner', 'dependent'], ['scanner', 'dependent'],
      ['barcode printer', 'dependent'], ['barcode scanner', 'dependent'], ['finger print', 'dependent'],
      ['monitor', 'dependent'], ['touch screen', 'dependent'], ['projector', 'dependent'],
      ['camera', 'dependent'], ['ip camera', 'dependent'], ['speaker', 'dependent'], ['mic', 'dependent'],
      ['volume', 'dependent'],
      ['router', 'network'], ['switch', 'network'], ['access point', 'network'], ['internet point', 'network'],
      ['flash internet', 'network'], ['rack', 'network'], ['ups', 'network'], ['dvr/nvr', 'network'],
      ['amplifier', 'network'],
      ['phone', 'other'], ['tablet', 'other'], ['other', 'other'],
    ];
    const upsert = db.prepare(`
      INSERT INTO device_types (name, category, icon) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET category = excluded.category, icon = COALESCE(device_types.icon, excluded.icon)
    `);
    const icon = (name) => name.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    types.forEach(([name, category]) => upsert.run(name, category, icon(name)));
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
