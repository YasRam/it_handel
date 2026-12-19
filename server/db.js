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
  {
    // Helpdesk / ticketing: tickets linked to devices and locations, teams, SLA, conversation with
    // internal notes, attachments, history, watchers, notifications, canned replies, knowledge base
    // and recurring maintenance. The old "request" tasks become tickets.
    name: 'tickets',
    sql: `
      ALTER TABLE users ADD COLUMN email TEXT;
      CREATE UNIQUE INDEX idx_users_email ON users (LOWER(email)) WHERE email IS NOT NULL;

      CREATE TABLE teams (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE team_members (
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (team_id, user_id)
      );
      CREATE TABLE sla_policies (
        priority TEXT PRIMARY KEY CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
        response_minutes INTEGER NOT NULL CHECK (response_minutes > 0),
        resolve_minutes INTEGER NOT NULL CHECK (resolve_minutes > 0)
      );
      INSERT INTO sla_policies (priority, response_minutes, resolve_minutes) VALUES
        ('urgent', 30, 240), ('high', 60, 480), ('medium', 240, 1440), ('low', 480, 4320);

      CREATE TABLE recurring_tickets (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        category TEXT NOT NULL DEFAULT 'maintenance',
        priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
        location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
        team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
        assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        interval_days INTEGER NOT NULL CHECK (interval_days BETWEEN 1 AND 3660),
        next_run_at TIMESTAMPTZ NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE tickets (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        type TEXT NOT NULL DEFAULT 'incident' CHECK (type IN ('incident', 'service_request', 'problem', 'change')),
        category TEXT NOT NULL DEFAULT 'other',
        priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'open', 'in_progress', 'pending', 'resolved', 'closed')),
        source TEXT NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'staff', 'email', 'recurring')),
        location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
        requester_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
        device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
        parent_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
        merged_into_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
        recurring_id INTEGER REFERENCES recurring_tickets(id) ON DELETE SET NULL,
        approval_status TEXT CHECK (approval_status IN ('pending', 'approved', 'rejected')),
        approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        resolution TEXT,
        rating INTEGER CHECK (rating BETWEEN 1 AND 5),
        rating_comment TEXT,
        due_response_at TIMESTAMPTZ,
        due_resolve_at TIMESTAMPTZ,
        first_response_at TIMESTAMPTZ,
        resolved_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ,
        paused_at TIMESTAMPTZ,
        paused_seconds INTEGER NOT NULL DEFAULT 0,
        breach_notified BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE ticket_comments (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        internal BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE ticket_attachments (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        comment_id INTEGER REFERENCES ticket_comments(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        internal BOOLEAN NOT NULL DEFAULT false,
        uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE ticket_events (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        field TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE ticket_watchers (
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (ticket_id, user_id)
      );
      CREATE TABLE notifications (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        kind TEXT NOT NULL,
        data TEXT,
        read_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE canned_responses (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE kb_articles (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other',
        published BOOLEAN NOT NULL DEFAULT true,
        views INTEGER NOT NULL DEFAULT 0,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE INDEX idx_tickets_status ON tickets(status);
      CREATE INDEX idx_tickets_location ON tickets(location_id);
      CREATE INDEX idx_tickets_requester ON tickets(requester_id);
      CREATE INDEX idx_tickets_assignee ON tickets(assignee_id);
      CREATE INDEX idx_tickets_device ON tickets(device_id);
      CREATE INDEX idx_tickets_parent ON tickets(parent_id);
      CREATE INDEX idx_ticket_comments_ticket ON ticket_comments(ticket_id);
      CREATE INDEX idx_ticket_attachments_ticket ON ticket_attachments(ticket_id);
      CREATE INDEX idx_ticket_events_ticket ON ticket_events(ticket_id);
      CREATE INDEX idx_ticket_watchers_user ON ticket_watchers(user_id);
      CREATE INDEX idx_notifications_user ON notifications(user_id, read_at);
      CREATE INDEX idx_recurring_next ON recurring_tickets(next_run_at) WHERE active;

      -- Old helpdesk requests (tasks of type "request") become tickets.
      INSERT INTO tickets (title, description, type, status, source, location_id, requester_id,
                           created_at, updated_at, first_response_at, resolved_at)
      SELECT LEFT(text, 200), text, 'service_request',
             CASE status WHEN 'task' THEN 'new' WHEN 'in_progress' THEN 'in_progress' ELSE 'resolved' END,
             'portal', location_id, created_by, created_at, COALESCE(completed_at, started_at, created_at),
             started_at, completed_at
      FROM todos WHERE type = 'request' ORDER BY id;
      DELETE FROM todos WHERE type = 'request';
    `,
  },
  {
    // Account management: profile fields, disabling instead of deleting, forced password change,
    // last login, lockout after repeated failed logins, and password-reset tokens (stored hashed).
    name: 'user_accounts',
    sql: `
      ALTER TABLE users ADD COLUMN full_name TEXT;
      ALTER TABLE users ADD COLUMN phone TEXT;
      ALTER TABLE users ADD COLUMN department TEXT;
      ALTER TABLE users ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN locked_until TIMESTAMPTZ;
      -- Raised to sign a user out everywhere; each session remembers the value it started with.
      ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ
      );
      CREATE INDEX idx_password_resets_user ON password_resets(user_id);

      -- One-time setup steps that must not repeat (e.g. an account the owner may later delete).
      CREATE TABLE app_flags (
        name TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `,
  },
  {
    // Lines, rectangles and room names drawn on top of a floor map. Stored as data (map fractions 0..1),
    // not as pixels in the image, so they stay sharp, can be edited, and room names can be searched.
    name: 'map_shapes',
    sql: `
      CREATE TABLE map_shapes (
        id SERIAL PRIMARY KEY,
        map_id INTEGER NOT NULL REFERENCES floor_maps(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('line', 'rect', 'label')),
        data TEXT NOT NULL,
        label TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_map_shapes_map ON map_shapes(map_id);
    `,
  },
  {
    // Device types: display names in Arabic and English, a manual order, and extra fields per type.
    // A device's values for those fields are kept in device_specs under the field's key.
    name: 'device_type_details',
    sql: `
      ALTER TABLE device_types ADD COLUMN name_ar TEXT;
      ALTER TABLE device_types ADD COLUMN name_en TEXT;
      ALTER TABLE device_types ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
      UPDATE device_types SET position = o.rn
        FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY name) AS rn FROM device_types) o
        WHERE device_types.id = o.id;

      CREATE TABLE device_type_fields (
        id SERIAL PRIMARY KEY,
        type_id INTEGER NOT NULL REFERENCES device_types(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        label_ar TEXT,
        label_en TEXT,
        kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'number', 'date', 'select')),
        options TEXT,
        required BOOLEAN NOT NULL DEFAULT FALSE,
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE (type_id, key)
      );
    `,
  },
  {
    // Roles made of separate permissions (screen + action), given to a user per location.
    // `base` keeps the older behaviour of each part of the app (what a provider/user/viewer sees by default).
    name: 'roles_and_location_access',
    sql: `
      CREATE TABLE roles (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        base TEXT NOT NULL CHECK (base IN ('provider', 'user', 'viewer')),
        permissions TEXT NOT NULL DEFAULT '[]',
        built_in BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE user_locations (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
        PRIMARY KEY (user_id, location_id)
      );
    `,
  },
  {
    // Requests that need someone's approval: buying something, upgrading or moving a device.
    // (Decommissioning keeps its own table, decommission_requests.)
    name: 'requests',
    sql: `
      CREATE TABLE requests (
        id SERIAL PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('purchase', 'upgrade', 'transfer')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
        target_place_id INTEGER REFERENCES places(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        details TEXT,
        quantity INTEGER,
        estimated_cost NUMERIC(12, 2),
        requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        decided_at TIMESTAMPTZ,
        decision_note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_requests_status ON requests(status, location_id);
    `,
  },
  {
    // Browser push: one row per browser/phone that turned notifications on. App-wide settings hold
    // the server's push keys (created on first use).
    name: 'push',
    sql: `
      CREATE TABLE push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        lang TEXT NOT NULL DEFAULT 'ar',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    // Undo: every change to the main tables is recorded with its transaction id. Each API request that
    // changes data runs in one transaction, and its activity-log entry keeps that id, so an admin can
    // undo exactly what that action changed.
    name: 'history',
    sql: `
      CREATE TABLE row_history (
        id BIGSERIAL PRIMARY KEY,
        tx_id BIGINT NOT NULL,
        table_name TEXT NOT NULL,
        op TEXT NOT NULL,
        old_data JSONB,
        new_data JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_row_history_tx ON row_history(tx_id);
      ALTER TABLE activity_log ADD COLUMN tx_id BIGINT DEFAULT txid_current();
      ALTER TABLE activity_log ADD COLUMN undone_at TIMESTAMPTZ;
      ALTER TABLE activity_log ADD COLUMN undone_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX idx_activity_tx ON activity_log(tx_id);

      CREATE FUNCTION record_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO row_history (tx_id, table_name, op, old_data, new_data)
        VALUES (
          txid_current(), TG_TABLE_NAME, TG_OP,
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
        );
        RETURN NULL;
      END;
      $$;
      CREATE TRIGGER history_locations AFTER INSERT OR UPDATE OR DELETE ON locations FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_users AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_places AFTER INSERT OR UPDATE OR DELETE ON places FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_todos AFTER INSERT OR UPDATE OR DELETE ON todos FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_device_types AFTER INSERT OR UPDATE OR DELETE ON device_types FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_devices AFTER INSERT OR UPDATE OR DELETE ON devices FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_decommissioned_devices AFTER INSERT OR UPDATE OR DELETE ON decommissioned_devices FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_decommission_requests AFTER INSERT OR UPDATE OR DELETE ON decommission_requests FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_floor_maps AFTER INSERT OR UPDATE OR DELETE ON floor_maps FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_floor_map_access AFTER INSERT OR UPDATE OR DELETE ON floor_map_access FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_device_specs AFTER INSERT OR UPDATE OR DELETE ON device_specs FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_device_links AFTER INSERT OR UPDATE OR DELETE ON device_links FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_components AFTER INSERT OR UPDATE OR DELETE ON components FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_teams AFTER INSERT OR UPDATE OR DELETE ON teams FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_team_members AFTER INSERT OR UPDATE OR DELETE ON team_members FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_sla_policies AFTER INSERT OR UPDATE OR DELETE ON sla_policies FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_recurring_tickets AFTER INSERT OR UPDATE OR DELETE ON recurring_tickets FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_tickets AFTER INSERT OR UPDATE OR DELETE ON tickets FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_ticket_comments AFTER INSERT OR UPDATE OR DELETE ON ticket_comments FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_ticket_watchers AFTER INSERT OR UPDATE OR DELETE ON ticket_watchers FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_canned_responses AFTER INSERT OR UPDATE OR DELETE ON canned_responses FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_kb_articles AFTER INSERT OR UPDATE OR DELETE ON kb_articles FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_map_shapes AFTER INSERT OR UPDATE OR DELETE ON map_shapes FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_device_type_fields AFTER INSERT OR UPDATE OR DELETE ON device_type_fields FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_roles AFTER INSERT OR UPDATE OR DELETE ON roles FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_user_locations AFTER INSERT OR UPDATE OR DELETE ON user_locations FOR EACH ROW EXECUTE FUNCTION record_history();
      CREATE TRIGGER history_requests AFTER INSERT OR UPDATE OR DELETE ON requests FOR EACH ROW EXECUTE FUNCTION record_history();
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

/**
 * Supabase also publishes every table through its own web API (PostgREST) to anyone holding the
 * project's public key. The app never uses that API: only this server talks to the database (as the
 * tables' owner, which row-level security does not limit). So: turn on row-level security with no
 * policies on every table, and take all rights away from Supabase's public roles. Runs at every start
 * so tables added later are covered too; does nothing harmful on plain Postgres or PGlite.
 */
async function lockPublicApi(instance) {
  await instance.exec(`
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
      END LOOP;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
        REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
      END IF;
    END $$;
  `);
}

/** Built-in roles (provider, user, viewer, requester) exist in every database. */
async function ensureBuiltInRolesOn(instance) {
  const { BUILT_IN } = require('./lib/permissions'); // eslint-disable-line global-require
  for (const r of BUILT_IN) {
    // eslint-disable-next-line no-await-in-loop
    if (!await instance.get('SELECT id FROM roles WHERE name = ?', r.name)) {
      // eslint-disable-next-line no-await-in-loop
      await instance.run('INSERT INTO roles (name, base, permissions, built_in) VALUES (?, ?, ?, TRUE)', r.name, r.base, JSON.stringify(r.permissions));
    }
  }
}

async function runMigrations(db, upTo = migrations.length) {
  // Several server instances can start at once (serverless): a Postgres advisory lock lets one migrate at a time.
  if (db.driver?.kind === 'postgres') {
    return db.tx(async () => {
      await db.exec('SELECT pg_advisory_xact_lock(727274)');
      return migrateUnlocked(db, upTo);
    });
  }
  return migrateUnlocked(db, upTo);
}

async function migrateUnlocked(db, upTo) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await db.all('SELECT version FROM schema_migrations')).map((r) => r.version));
  for (let i = 0; i < Math.min(upTo, migrations.length); i += 1) {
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
        await db.run("UPDATE users SET must_change_password = TRUE WHERE username = 'admin'");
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
const start = async () => {
  if (instance) await instance.close().catch(() => {});
  instance = await connect({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
  if (config.isTest && config.databaseUrl) {
    // Test runs against a real Postgres start from an empty schema (only ever with TEST_DATABASE_URL).
    await instance.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  await runMigrations(instance);
  await lockPublicApi(instance);
  await ensureBuiltInRolesOn(instance);
  await seed(instance);
  await warnAboutDemoPasswords(instance);
  return instance;
};
const ready = start();
ready.catch((err) => {
  console.error('Database start-up failed:', err);
  process.exitCode = 1;
});

// A failed start (e.g. database briefly down) is retried on the next call instead of failing forever.
let current = ready;
const getDb = () => {
  current = current.catch(() => start());
  return current;
};
const call = (method) => async (...args) => (await getDb())[method](...args);

const db = {
  ready,
  get: call('get'),
  all: call('all'),
  run: call('run'),
  insert: call('insert'),
  exec: call('exec'),
  tx: call('tx'),
  close: async () => (await getDb()).close(),
  get kind() { return instance?.driver.kind; },
  hashPassword,
  runMigrations, // for tests
};

module.exports = db;
