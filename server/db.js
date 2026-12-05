const crypto = require('crypto');
const config = require('./config');
const { connect } = require('./lib/database');
const { hashPassword } = require('./lib/passwords');

/**
 * Postgres database (Supabase in production, PGlite locally and in tests).
 *
 * `db` is usable right away: every call waits until the connection, migrations and seed are done.
 *   await db.get(sql, ...params)    first row or undefined
 *   await db.all(sql, ...params)    all rows
 *   await db.run(sql, ...params)    { changes }
 *   await db.insert(sql, ...params) new row id
 *   await db.tx(async () => ...)    transaction (nested queries join it)
 */

// ---------- migrations ----------
// Each runs once, in a transaction, and is recorded in schema_migrations.
// To change the schema later, append a new entry (never edit an applied one).
const migrations = [
  {
    name: 'baseline',
    sql: `
      CREATE TABLE locations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE places (
        id SERIAL PRIMARY KEY,
        location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (location_id, name)
      );
      CREATE TABLE todos (
        id SERIAL PRIMARY KEY,
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'task',
        type TEXT NOT NULL DEFAULT 'user',
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ
      );
      CREATE TABLE activity_log (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER,
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        details TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE device_types (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL DEFAULT 'other',
        icon TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE devices (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        label TEXT,
        model TEXT,
        serial_number TEXT,
        "user" TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        location TEXT,
        purchase_date TEXT,
        notes TEXT,
        technical_condition TEXT,
        reason_for_decommissioning TEXT,
        decommissioning_date TEXT,
        place_id INTEGER REFERENCES places(id),
        map_x DOUBLE PRECISION,
        map_y DOUBLE PRECISION,
        net_type TEXT,
        net_via_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE decommissioned_devices (
        id SERIAL PRIMARY KEY,
        original_device_id INTEGER,
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        type TEXT NOT NULL,
        model TEXT,
        serial_number TEXT,
        "user" TEXT,
        status TEXT,
        location TEXT,
        purchase_date TEXT,
        notes TEXT,
        technical_condition TEXT,
        reason_for_decommissioning TEXT,
        decommissioning_date TEXT,
        created_at TIMESTAMPTZ,
        decommissioned_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE decommission_requests (
        id SERIAL PRIMARY KEY,
        device_id INTEGER NOT NULL, -- kept after the device is decommissioned (history)
        requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        technical_condition TEXT,
        reason_for_decommissioning TEXT,
        decommissioning_date TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Floor maps: one drawing per place; devices get a position, specs, links, an internet source
      -- and detachable components from a per-location inventory.
      CREATE TABLE floor_maps (
        id SERIAL PRIMARY KEY,
        place_id INTEGER NOT NULL UNIQUE REFERENCES places(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        floor TEXT,
        image_file TEXT NOT NULL,
        image_width INTEGER NOT NULL,
        image_height INTEGER NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE floor_map_access (
        map_id INTEGER NOT NULL REFERENCES floor_maps(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission TEXT NOT NULL CHECK (permission IN ('none', 'view', 'edit')),
        PRIMARY KEY (map_id, user_id)
      );
      CREATE TABLE device_specs (
        id SERIAL PRIMARY KEY,
        device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE device_links (
        child_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        parent_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        PRIMARY KEY (child_id, parent_id),
        CHECK (child_id <> parent_id)
      );
      CREATE TABLE components (
        id SERIAL PRIMARY KEY,
        location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'internal' CHECK (kind IN ('internal', 'external')),
        spec TEXT,
        serial_number TEXT,
        device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Sessions (express-session store in lib/sessionStore.js).
      CREATE TABLE sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX idx_devices_place ON devices(place_id);
      CREATE INDEX idx_devices_net_via ON devices(net_via_id);
      CREATE INDEX idx_places_location ON places(location_id);
      CREATE INDEX idx_todos_location ON todos(location_id);
      CREATE INDEX idx_todos_type_creator ON todos(type, created_by);
      CREATE INDEX idx_activity_created ON activity_log(created_at);
      CREATE INDEX idx_decom_req_device ON decommission_requests(device_id, status);
      CREATE INDEX idx_decom_devices_location ON decommissioned_devices(location_id);
      CREATE INDEX idx_specs_device ON device_specs(device_id);
      CREATE INDEX idx_links_parent ON device_links(parent_id);
      CREATE INDEX idx_components_location ON components(location_id);
      CREATE INDEX idx_components_device ON components(device_id);
      CREATE INDEX idx_sessions_expires ON sessions(expires_at);
    `,
  },
];

// Categories decide what a device can have: main devices get specs and components,
// dependent devices link to main/network devices, network devices are internet sources.
const DEVICE_TYPES = [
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
const iconName = (name) => name.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function runMigrations(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await db.all('SELECT version FROM schema_migrations')).map((r) => r.version));
  for (let i = 0; i < migrations.length; i += 1) {
    const version = i + 1;
    if (done.has(version)) continue;
    // eslint-disable-next-line no-await-in-loop
    await db.tx(async () => {
      await db.exec(migrations[i].sql);
      await db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', version, migrations[i].name);
    });
  }
}

async function seed(db) {
  await db.tx(async () => {
    for (const [name, category] of DEVICE_TYPES) {
      // eslint-disable-next-line no-await-in-loop
      await db.run(`INSERT INTO device_types (name, category, icon) VALUES (?, ?, ?)
                    ON CONFLICT (name) DO UPDATE SET category = excluded.category,
                      icon = COALESCE(device_types.icon, excluded.icon)`, name, category, iconName(name));
    }
    if ((await db.get('SELECT COUNT(*) AS c FROM locations')).c === 0) {
      const lid = await db.insert('INSERT INTO locations (name) VALUES (?)', 'Main Office');
      await db.run('INSERT INTO places (location_id, name) VALUES (?, ?)', lid, 'Floor 1');
    }
    const hasUsers = (await db.get('SELECT COUNT(*) AS c FROM users')).c > 0;
    if (hasUsers) return;
    const main = await db.get('SELECT id FROM locations WHERE name = ?', 'Main Office');
    const addUser = (u, p, r, l) => db.run(
      'INSERT INTO users (username, password_hash, role, location_id) VALUES (?, ?, ?, ?)',
      u, hashPassword(p), r, l
    );
    if (config.seedDemoUsers) {
      // Local development / tests only. Never enabled in production by default.
      await addUser('admin', 'admin123', 'admin', null);
      await addUser('user', 'user123', 'user', main?.id ?? null);
      await addUser('provider', 'provider123', 'provider', main?.id ?? null);
      await addUser('viewer', 'viewer123', 'viewer', main?.id ?? null);
    } else {
      // Production first run: one admin with the password from ADMIN_PASSWORD, or a random one shown once.
      const password = config.initialAdminPassword || crypto.randomBytes(12).toString('base64url');
      await addUser('admin', password, 'admin', null);
      if (!config.initialAdminPassword) {
        console.log(`[setup] Created user "admin" with password: ${password}  (change it after first login)`);
      }
    }
  });
}

/** In production, warn loudly if any account still uses a well-known demo password. */
async function warnAboutDemoPasswords(db) {
  if (!config.isProduction) return;
  const bcrypt = require('bcryptjs');
  const demo = { admin: 'admin123', user: 'user123', provider: 'provider123', viewer: 'viewer123' };
  for (const [username, pw] of Object.entries(demo)) {
    // eslint-disable-next-line no-await-in-loop
    const row = await db.get('SELECT password_hash FROM users WHERE username = ?', username);
    if (row?.password_hash?.startsWith('$2') && bcrypt.compareSync(pw, row.password_hash)) {
      console.warn(`[security] User "${username}" still uses the demo password. Change it now.`);
    }
  }
}

let instance = null;
const ready = (async () => {
  instance = await connect({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
  if (config.isTest && config.databaseUrl) {
    // Test runs against a real Postgres start from an empty schema (only ever with TEST_DATABASE_URL).
    await instance.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  await runMigrations(instance);
  await seed(instance);
  await warnAboutDemoPasswords(instance);
  return instance;
})();
ready.catch((err) => {
  console.error('Database start-up failed:', err);
  process.exitCode = 1;
});

const call = (method) => async (...args) => (await ready)[method](...args);

const db = {
  ready,
  get: call('get'),
  all: call('all'),
  run: call('run'),
  insert: call('insert'),
  exec: call('exec'),
  tx: call('tx'),
  close: async () => (await ready).close(),
  get kind() { return instance?.driver.kind; },
  hashPassword,
};

module.exports = db;
