// web-push is an ES module: load it with import() so this works on every Node version.
let webpushPromise = null;
const loadWebPush = () => {
  if (!webpushPromise) webpushPromise = import('web-push').then((m) => m.default || m);
  return webpushPromise;
};
const db = require('../db');
const config = require('../config');
const { setPushSender } = require('./notify');

/**
 * Browser / phone push notifications (Web Push). The server's key pair is created once and kept in
 * app_settings, so nothing has to be configured. Sends are awaited (serverless functions stop after
 * the response) and failures never break the request that caused them.
 */
let keysPromise = null;
function keys() {
  if (!keysPromise) {
    keysPromise = (async () => {
      const row = await db.get("SELECT value FROM app_settings WHERE key = 'vapid'");
      if (row) return JSON.parse(row.value);
      const k = (await loadWebPush()).generateVAPIDKeys();
      await db.run("INSERT INTO app_settings (key, value) VALUES ('vapid', ?) ON CONFLICT (key) DO NOTHING", JSON.stringify(k));
      return JSON.parse((await db.get("SELECT value FROM app_settings WHERE key = 'vapid'")).value);
    })().catch((e) => { keysPromise = null; throw e; });
  }
  return keysPromise;
}

const publicKey = async () => (await keys()).publicKey;

// Short texts per language; the app shows the full text in the bell.
const TEXT = {
  ar: {
    task_new: (d) => `مهمة جديدة: ${d.text || ''}`,
    request_new: (d) => `طلب يحتاج موافقتك: ${d.title || ''}`,
    request_approved: (d) => `تمت الموافقة على طلبك: ${d.title || ''}`,
    request_rejected: (d) => `تم رفض طلبك: ${d.title || ''}`,
    ticket: (d) => `${d.number || ''} ${d.title || ''}`.trim(),
  },
  en: {
    task_new: (d) => `New task: ${d.text || ''}`,
    request_new: (d) => `Request needs your approval: ${d.title || ''}`,
    request_approved: (d) => `Your request was approved: ${d.title || ''}`,
    request_rejected: (d) => `Your request was rejected: ${d.title || ''}`,
    ticket: (d) => `${d.number || ''} ${d.title || ''}`.trim(),
  },
};

function message(kind, data, lang) {
  const dict = TEXT[lang] || TEXT.ar;
  const body = (dict[kind] || dict.ticket)(data).slice(0, 180);
  // Where a click goes: the ticket, the tasks or the requests.
  let url = '/';
  if (data.ticket_id) url = `/?ticket=${data.ticket_id}`;
  else if (kind === 'task_new') url = '/?section=todos';
  else if (kind.startsWith('request')) url = '/?section=pending-requests';
  return JSON.stringify({ title: 'Management', body, url, tag: `${kind}-${data.id || data.ticket_id || ''}` });
}

async function sendPush(userIds, kind, data) {
  if (!userIds.length) return;
  const subs = await db.all(`SELECT * FROM push_subscriptions WHERE user_id IN (${userIds.map(() => '?').join(',')})`, ...userIds);
  if (!subs.length) return;
  const k = await keys();
  const webpush = await loadWebPush();
  const subject = config.publicUrl || 'mailto:admin@example.com';
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        message(kind, data, s.lang),
        { vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 24 * 3600, timeout: 5000 }
      );
    } catch (e) {
      // The browser dropped the subscription: forget it.
      if (e.statusCode === 404 || e.statusCode === 410) await db.run('DELETE FROM push_subscriptions WHERE id = ?', s.id);
      else console.error('[push]', e.statusCode || '', e.message);
    }
  }));
}

if (!config.isTest) setPushSender(sendPush);

module.exports = { publicKey, sendPush, message };
