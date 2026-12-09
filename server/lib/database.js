const { AsyncLocalStorage } = require('async_hooks');

/**
 * One small async API over Postgres, whichever engine runs it:
 *  - `pg` (a real Postgres, e.g. Supabase) when DATABASE_URL is set,
 *  - PGlite (Postgres compiled to WebAssembly, in-process) otherwise: local development,
 *    tests and the e2e server need no database installation.
 *
 * SQL uses `?` placeholders (converted to $1, $2...).
 * Inside db.tx(fn) every query made by fn — including helpers it calls — runs on the same
 * transaction (tracked with AsyncLocalStorage), so code does not have to pass a client around.
 */

const txStore = new AsyncLocalStorage();

/** `?` -> `$n`, skipping question marks inside quoted strings. */
function toPg(sql) {
  let n = 0;
  let out = '';
  let quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i];
    if (quote) {
      if (c === quote) quote = null;
      out += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      out += c;
    } else if (c === '?') {
      n += 1;
      out += `$${n}`;
    } else {
      out += c;
    }
  }
  return out;
}

const flat = (params) => (params.length === 1 && Array.isArray(params[0]) ? params[0] : params)
  .map((v) => (v === undefined ? null : v));

class Database {
  constructor(driver) {
    this.driver = driver;
  }

  conn() {
    return txStore.getStore() || this.driver;
  }

  async query(sql, params = []) {
    return this.conn().query(toPg(sql), params);
  }

  async all(sql, ...params) {
    return (await this.query(sql, flat(params))).rows;
  }

  async get(sql, ...params) {
    return (await this.query(sql, flat(params))).rows[0];
  }

  async run(sql, ...params) {
    const r = await this.query(sql, flat(params));
    return { changes: r.rowCount };
  }

  /** INSERT ... and return the new row's id. */
  async insert(sql, ...params) {
    const r = await this.query(`${sql.trim().replace(/;$/, '')} RETURNING id`, flat(params));
    return r.rows[0].id;
  }

  /** Several statements without parameters (schema changes). */
  async exec(sql) {
    return this.conn().exec(sql);
  }

  /** Runs fn in a transaction; nested calls join the outer transaction. */
  async tx(fn) {
    if (txStore.getStore()) return fn();
    return this.driver.transaction((conn) => txStore.run(conn, fn));
  }

  async close() {
    return this.driver.close();
  }
}

// ---------- drivers ----------

function pgDriver(rawConnectionString) {
  const { Pool, types } = require('pg');
  // TLS is set below; drop sslmode/supa/pgbouncer from the URL (recent pg treats sslmode=require as full
  // certificate checking, and the other two are hints for other clients).
  const url = new URL(rawConnectionString);
  const sslDisabled = url.searchParams.get('sslmode') === 'disable';
  ['sslmode', 'supa', 'pgbouncer'].forEach((p) => url.searchParams.delete(p));
  const connectionString = url.toString();
  types.setTypeParser(20, (v) => parseInt(v, 10)); // COUNT(*) and bigint ids as numbers
  types.setTypeParser(1700, (v) => parseFloat(v)); // numeric
  const ssl = sslDisabled || /localhost|127\.0\.0\.1/.test(url.hostname)
    ? false
    : { rejectUnauthorized: false }; // Supabase pooler uses TLS
  const pool = new Pool({ connectionString, ssl, max: Number(process.env.DB_POOL_SIZE || (process.env.VERCEL ? 2 : 5)) });
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));
  const wrap = (client) => ({
    query: (sql, params) => client.query(sql, params),
    exec: (sql) => client.query(sql),
  });
  return {
    kind: 'postgres',
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function pgliteDriver(dataDir) {
  const { PGlite, types } = await import('@electric-sql/pglite');
  const parsers = { [types.INT8]: (v) => parseInt(v, 10), [types.NUMERIC]: (v) => parseFloat(v) };
  // PGlite creates only the last folder of the path, so make the parents first (fresh install).
  if (dataDir) require('fs').mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? new PGlite(dataDir, { parsers }) : new PGlite({ parsers });
  await db.waitReady;
  const wrap = (q) => ({
    async query(sql, params) {
      const r = await q.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    exec: (sql) => q.exec(sql),
  });
  return {
    kind: 'pglite',
    ...wrap(db),
    transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  };
}

async function connect({ databaseUrl, pgliteDir }) {
  const driver = databaseUrl ? pgDriver(databaseUrl) : await pgliteDriver(pgliteDir);
  return new Database(driver);
}

module.exports = { connect, Database, toPg };
