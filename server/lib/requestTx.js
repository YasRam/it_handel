const db = require('../db');

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Signing in/out keeps its own writes (failed-login counters must stay even when the answer is 401);
// e-mail and scheduled jobs are not user actions.
const SKIP = [/^\/api\/login$/, /^\/api\/logout$/, /^\/api\/cron\//, /^\/api\/tickets\/inbound-email$/, /^\/api\/push\//];
const ROLLBACK = Symbol('rollback');

/**
 * Runs each request that changes data in one database transaction: all of its changes are saved
 * together (or not at all on a server error), and they share one transaction id, which the
 * activity log keeps so an admin can undo that action. The response is held until the commit.
 */
function requestTransaction(req, res, next) {
  const path = req.originalUrl.split('?')[0];
  if (!CHANGES.has(req.method) || !req.user || SKIP.some((r) => r.test(path))) return next();
  const end = res.end;
  let endArgs = null;
  const finished = new Promise((resolve) => {
    res.end = (...args) => { endArgs = args; resolve(); return res; };
  });
  db.tx(async () => {
    next();
    await finished;
    if (res.statusCode >= 500) throw ROLLBACK;
  })
    .then(() => true, (err) => {
      if (err === ROLLBACK) return true; // the handler already answered with its error
      console.error('Request transaction failed:', err);
      return false;
    })
    .then((ok) => {
      res.end = end;
      if (ok && endArgs) {
        end.apply(res, endArgs);
      } else if (!res.headersSent) {
        // The changes were not saved (e.g. the commit failed): do not report success.
        res.statusCode = 500;
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        end.call(res, JSON.stringify({ error: 'Internal server error' }));
      }
    });
  return undefined;
}

module.exports = { requestTransaction };
