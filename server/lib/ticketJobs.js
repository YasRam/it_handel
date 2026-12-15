const db = require('../db');
const T = require('./tickets');

/**
 * Background helpdesk work, run every few minutes by the server (and on start-up, which on a free
 * host is also when the site wakes up):
 *  - open tickets for recurring maintenance that is due,
 *  - warn the assignee (or the team) once when a ticket breaks its SLA,
 *  - close tickets that stayed "resolved" for AUTO_CLOSE_DAYS without the requester reopening them.
 */
async function runRecurring() {
  const { createTicket } = require('../routes/tickets');
  const due = await db.all('SELECT * FROM recurring_tickets WHERE active AND next_run_at <= now() ORDER BY id');
  let created = 0;
  for (const r of due) {
    /* eslint-disable no-await-in-loop */
    const creator = (r.created_by && await db.get('SELECT * FROM users WHERE id = ?', r.created_by))
      || await db.get("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
    if (!creator) continue;
    await createTicket({ ...creator, role: creator.role === 'admin' || creator.role === 'provider' ? creator.role : 'admin' }, {
      title: r.title, description: r.description, type: 'service_request', category: r.category, priority: r.priority,
      location_id: r.location_id, device_id: r.device_id, team_id: r.team_id, assignee_id: r.assignee_id,
      requester_id: creator.id, source: 'recurring', recurring_id: r.id,
    });
    created += 1;
    // Next run after now (skips missed runs while the server was asleep instead of creating a backlog).
    await db.run(`UPDATE recurring_tickets SET next_run_at = next_run_at
        + (FLOOR(EXTRACT(EPOCH FROM now() - next_run_at) / (interval_days * 86400)) + 1) * interval_days * interval '1 day'
      WHERE id = ?`, r.id);
    /* eslint-enable no-await-in-loop */
  }
  return created;
}

async function notifyBreaches() {
  const rows = await db.all(`SELECT t.* FROM tickets t WHERE ${T.OVERDUE_SQL} AND NOT t.breach_notified`);
  for (const t of rows) {
    /* eslint-disable no-await-in-loop */
    await db.run('UPDATE tickets SET breach_notified = true WHERE id = ?', t.id);
    const to = t.assignee_id ? [t.assignee_id] : await T.triageRecipients(t);
    await T.notify(to, t, 'overdue', null);
    /* eslint-enable no-await-in-loop */
  }
  return rows.length;
}

async function autoClose() {
  const rows = await db.all(`SELECT id FROM tickets WHERE status = 'resolved'
    AND resolved_at < now() - (? * interval '1 day')`, T.AUTO_CLOSE_DAYS);
  for (const { id } of rows) {
    /* eslint-disable no-await-in-loop */
    await db.run("UPDATE tickets SET status = 'closed', closed_at = now(), updated_at = now() WHERE id = ?", id);
    await T.recordEvent(id, null, 'status', 'resolved', 'closed');
    /* eslint-enable no-await-in-loop */
  }
  return rows.length;
}

async function runTicketJobs() {
  const out = { recurring: 0, breaches: 0, closed: 0 };
  try {
    out.recurring = await runRecurring();
    out.breaches = await notifyBreaches();
    out.closed = await autoClose();
    // Undo history is kept for 180 days; changes not tied to an action (e.g. sign-ins) for 7.
    await db.run(`DELETE FROM row_history WHERE created_at < now() - interval '180 days'
      OR (created_at < now() - interval '7 days' AND NOT EXISTS (SELECT 1 FROM activity_log a WHERE a.tx_id = row_history.tx_id))`);
  } catch (err) {
    console.error('[tickets] background job failed:', err.message);
  }
  return out;
}

/**
 * Serverless hosts (Vercel) have no process that keeps running, so the jobs run from regular traffic:
 * at most once every few minutes per instance, before answering the request that triggered them.
 * A daily cron call (/api/cron/ticket-jobs) covers quiet days.
 */
let lastRun = 0;
async function runTicketJobsIfDue(minGapMs = 5 * 60 * 1000) {
  if (Date.now() - lastRun < minGapMs) return null;
  lastRun = Date.now();
  return runTicketJobs();
}

function startTicketJobs(intervalMs = 5 * 60 * 1000) {
  runTicketJobs();
  const timer = setInterval(runTicketJobs, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { runTicketJobs, runTicketJobsIfDue, runRecurring, notifyBreaches, autoClose, startTicketJobs };
