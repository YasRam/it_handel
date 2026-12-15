const express = require('express');
const db = require('../db');
const { badRequest } = require('../lib/http');
const { requireAuth } = require('../middleware/auth');
const { publicKey } = require('../lib/push');

// Turning browser / phone notifications on and off for the signed-in user.
const router = express.Router();
router.use(requireAuth);

router.get('/key', async (req, res) => {
  res.json({ publicKey: await publicKey() });
});

router.post('/subscribe', async (req, res) => {
  const sub = req.body?.subscription;
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    throw badRequest('Invalid subscription');
  }
  const lang = req.body?.lang === 'en' ? 'en' : 'ar';
  await db.run(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, lang) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, lang = EXCLUDED.lang
  `, req.user.id, endpoint, p256dh, auth, lang);
  res.status(201).json({ ok: true });
});

router.delete('/subscribe', async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  await db.run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, req.user.id);
  res.json({ ok: true });
});

module.exports = router;
