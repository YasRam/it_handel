const path = require('path');
const fs = require('fs');
const express = require('express');
require('express-async-errors'); // async route errors reach the error handler
const cors = require('cors');
const helmet = require('helmet');
const session = require('express-session');
const config = require('./config');
const db = require('./db');
const { loadUser, blockUntilPasswordChanged } = require('./middleware/auth');
const { screenGuard } = require('./lib/permissions');
const { requestTransaction } = require('./lib/requestTx');

/** Floor maps: adding devices/drawings to a map or moving them is editing the map. */
const mapAction = (req) => {
  if (req.method === 'GET') return 'view';
  if (req.method === 'POST' && (req.path === '/' || req.path === '/import')) return 'create';
  if (req.method === 'DELETE' && /^\/\d+$/.test(req.path)) return 'delete';
  return 'edit';
};

/**
 * Tickets: everyone signed in may list theirs (the list is filtered); opening, replying, closing
 * and rating are "create"; changing a ticket as support staff is "manage".
 */
const ticketAction = (req) => {
  if (req.method === 'GET' || req.path === '/inbound-email') return null;
  if (req.method === 'DELETE') return /^\/\d+$/.test(req.path) ? 'delete' : 'create';
  if (req.method === 'PATCH' || /\/(merge|approval)$/.test(req.path)) return 'manage';
  return 'create';
};
const { notFoundHandler, errorHandler } = require('./middleware/errors');

const app = express();

if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      // Floor map drawings are fetched with credentials and shown/exported through blob: URLs.
      'img-src': ["'self'", 'data:', 'blob:'],
      // Web fonts come from Google Fonts only (instead of helmet's default "any https: origin").
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
      'connect-src': ["'self'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
    },
  },
}));
app.use(cors({
  // Only listed origins may make credentialed requests. Same-origin requests (no Origin header) are allowed.
  origin: (origin, cb) => cb(null, !origin || config.allowedOrigins.includes(origin)),
  credentials: true,
}));
// Requests that change data must come from this site or a listed origin (defence against cross-site
// request forgery on top of the SameSite cookie). Browsers send Origin / Sec-Fetch-Site on such requests.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const crossSite = req.get('sec-fetch-site') === 'cross-site';
  let sameHost = false;
  try { sameHost = !!origin && new URL(origin).host === req.get('host'); } catch { sameHost = false; }
  if ((origin && !sameHost && !config.allowedOrigins.includes(origin)) || (crossSite && !origin)) {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  return next();
});
app.use(express.json({ limit: '2mb' }));

function buildSessionStore() {
  if (config.isTest) return undefined; // default in-memory store is fine for tests
  const DbSessionStore = require('./lib/sessionStore');
  return new DbSessionStore(db, { ttlMs: config.sessionMaxAgeMs });
}

app.use(session({
  name: 'sid',
  secret: config.sessionSecret,
  store: buildSessionStore(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction, // HTTPS only in production
    maxAge: config.sessionMaxAgeMs,
  },
}));
app.use(loadUser);
app.use(blockUntilPasswordChanged);
app.use(requestTransaction);

app.use('/api', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/roles', require('./routes/roles'));
app.use('/api/push', require('./routes/push'));
app.use('/api/locations', screenGuard('locations', { open: ['GET'] }), require('./routes/locations'));
// Places belong to locations; adding one while adding a map is part of making the map.
app.use('/api/places', screenGuard('locations', { open: ['GET'], actions: (req) => (req.method === 'POST' ? ['edit', 'maps.create'] : 'edit') }), require('./routes/places'));
app.use('/api/activity', require('./routes/activity'));
app.use('/api/todos', screenGuard('todos'), require('./routes/todos'));
app.use('/api/device-types', screenGuard('device_types', { open: ['GET'], actions: (req) => (req.method === 'PUT' ? 'edit' : undefined) }), require('./routes/deviceTypes'));
app.use('/api/devices', screenGuard('devices'), require('./routes/devices'));
app.use('/api', require('./routes/decommission'));
app.use('/api/maps', screenGuard('maps', { actions: mapAction }), require('./routes/maps'));
app.use('/api/components', screenGuard('maps', { actions: (req) => (req.method === 'GET' ? 'view' : 'edit') }), require('./routes/components'));
app.use('/api/tickets', screenGuard('tickets', { actions: ticketAction }), require('./routes/tickets'));
// Listing is open (each person sees their own requests and the ones they may decide); the rest is checked per location.
app.use('/api/requests', screenGuard('requests', { actions: (req) => (req.method === 'GET' || /\/cancel$/.test(req.path) ? null : (/\/(approve|reject)$/.test(req.path) ? 'approve' : 'create')) }), require('./routes/requests'));
app.use('/api/helpdesk', require('./routes/helpdesk'));

// Daily cron on serverless hosts (Vercel Cron sends "Authorization: Bearer <CRON_SECRET>").
app.get('/api/cron/ticket-jobs', async (req, res) => {
  const expected = config.cronSecret ? `Bearer ${config.cronSecret}` : null;
  const given = String(req.get('authorization') || '');
  const crypto = require('crypto');
  if (!expected || given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(await require('./lib/ticketJobs').runTicketJobs());
});

// Health check for the host (also confirms the database is reachable).
app.get('/api/health', async (req, res) => {
  try {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true });
  } catch (err) {
    // Error code and message only (no connection string) so hosting problems can be diagnosed from the URL.
    res.status(503).json({ ok: false, code: err.code || null, error: String(err.message || '').replace(/postgres(ql)?:\/\/\S+/g, '[url]') });
  }
});

app.use('/api', notFoundHandler);

// Production: the same server also serves the built React app (one free web service).
const buildDir = path.join(__dirname, '..', 'build');
if (config.serveFrontend && fs.existsSync(path.join(buildDir, 'index.html'))) {
  app.use(express.static(buildDir, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(buildDir, 'index.html'));
  });
}

app.use(errorHandler);

module.exports = app;
