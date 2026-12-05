const session = require('express-session');

/**
 * express-session store kept in the app's own database (the "sessions" table),
 * so logins survive restarts and work the same on Postgres/Supabase and PGlite.
 */
class DbSessionStore extends session.Store {
  constructor(db, { ttlMs = 24 * 60 * 60 * 1000, cleanupMs = 15 * 60 * 1000 } = {}) {
    super();
    this.db = db;
    this.ttlMs = ttlMs;
    this.timer = setInterval(() => this.clearExpired().catch(() => {}), cleanupMs);
    this.timer.unref();
  }

  expiry(sess) {
    const ms = sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + this.ttlMs;
    return new Date(ms);
  }

  get(sid, cb) {
    this.db.get('SELECT sess FROM sessions WHERE sid = ? AND expires_at > now()', sid)
      .then((row) => cb(null, row ? JSON.parse(row.sess) : null), cb);
  }

  set(sid, sess, cb = () => {}) {
    this.db.run(`INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)
                 ON CONFLICT (sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at`,
    sid, JSON.stringify(sess), this.expiry(sess))
      .then(() => cb(null), cb);
  }

  touch(sid, sess, cb = () => {}) {
    this.db.run('UPDATE sessions SET expires_at = ? WHERE sid = ?', this.expiry(sess), sid).then(() => cb(null), cb);
  }

  destroy(sid, cb = () => {}) {
    this.db.run('DELETE FROM sessions WHERE sid = ?', sid).then(() => cb(null), cb);
  }

  clearExpired() {
    return this.db.run('DELETE FROM sessions WHERE expires_at <= now()');
  }
}

module.exports = DbSessionStore;
