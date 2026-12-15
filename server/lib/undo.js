const db = require('../db');

const pkCache = {};
/** Primary-key columns of a table (from the database itself). */
async function primaryKey(table) {
  if (!pkCache[table]) {
    const rows = await db.all(`
      SELECT kcu.column_name FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_name = kcu.table_name
      WHERE tc.table_name = ? AND tc.constraint_type = 'PRIMARY KEY' ORDER BY kcu.ordinal_position
    `, table);
    pkCache[table] = rows.map((r) => r.column_name);
  }
  return pkCache[table];
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const q = (name) => {
  if (!IDENT.test(name)) throw new Error(`Bad identifier ${name}`);
  return `"${name}"`;
};
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function pkWhere(table, row) {
  const pk = await primaryKey(table);
  if (!pk.length) throw new Error(`No primary key on ${table}`);
  return { sql: pk.map((c) => `${q(c)} = (jsonb_populate_record(NULL::${q(table)}, ?::jsonb)).${q(c)}`).join(' AND '), params: pk.map(() => JSON.stringify(row)) };
}

/** Changes recorded for one action (one transaction), oldest first. */
const changesOf = (txId) => db.all('SELECT * FROM row_history WHERE tx_id = ? ORDER BY id', txId);

/**
 * Later changes to the same rows (undoing would overwrite them). Returns how many there are.
 */
async function laterConflicts(changes) {
  if (!changes.length) return 0;
  const last = changes[changes.length - 1].id;
  let n = 0;
  for (const c of changes) {
    const row = json(c.new_data || c.old_data);
    // eslint-disable-next-line no-await-in-loop
    const pk = await primaryKey(c.table_name);
    if (!pk.length) continue; // eslint-disable-line no-continue
    const cond = pk.map((col) => `COALESCE(h.new_data, h.old_data)->>'${col}' = ?`).join(' AND ');
    // eslint-disable-next-line no-await-in-loop
    const r = await db.get(`SELECT COUNT(*) AS c FROM row_history h WHERE h.id > ? AND h.table_name = ? AND ${cond}`,
      last, c.table_name, ...pk.map((col) => String(row[col])));
    n += r.c;
  }
  return n;
}

/**
 * Reverses the changes of one action, newest first: inserted rows are deleted, updated rows get their
 * old values back, deleted rows are put back. Rows that depend on others (e.g. a device's specs) may
 * need a second pass once their parent is back, so each step runs in a savepoint and is retried.
 */
async function revert(changes) {
  let pending = [...changes].reverse();
  for (let pass = 0; pass < 5 && pending.length; pass += 1) {
    const failed = [];
    for (const c of pending) {
      const t = c.table_name;
      // eslint-disable-next-line no-await-in-loop
      await db.run('SAVEPOINT undo_step');
      try {
        if (c.op === 'INSERT') {
          // eslint-disable-next-line no-await-in-loop
          const w = await pkWhere(t, json(c.new_data));
          // eslint-disable-next-line no-await-in-loop
          await db.run(`DELETE FROM ${q(t)} WHERE ${w.sql}`, ...w.params);
        } else if (c.op === 'UPDATE') {
          const old = json(c.old_data);
          const cols = Object.keys(old).map(q);
          // eslint-disable-next-line no-await-in-loop
          const w = await pkWhere(t, json(c.new_data));
          // eslint-disable-next-line no-await-in-loop
          await db.run(`UPDATE ${q(t)} SET (${cols.join(', ')}) = (SELECT ${cols.join(', ')} FROM jsonb_populate_record(NULL::${q(t)}, ?::jsonb)) WHERE ${w.sql}`,
            JSON.stringify(old), ...w.params);
        } else if (c.op === 'DELETE') {
          // eslint-disable-next-line no-await-in-loop
          await db.run(`INSERT INTO ${q(t)} SELECT * FROM jsonb_populate_record(NULL::${q(t)}, ?::jsonb) ON CONFLICT DO NOTHING`, JSON.stringify(json(c.old_data)));
        }
        // eslint-disable-next-line no-await-in-loop
        await db.run('RELEASE SAVEPOINT undo_step');
      } catch (e) {
        // eslint-disable-next-line no-await-in-loop
        await db.run('ROLLBACK TO SAVEPOINT undo_step');
        failed.push({ c, e });
      }
    }
    pending = failed.map((f) => f.c);
    if (pending.length && pass === 4) {
      throw Object.assign(new Error('Some changes could not be undone'), { details: failed.map((f) => `${f.c.table_name}: ${f.e.message}`) });
    }
  }
}

module.exports = { changesOf, laterConflicts, revert };
