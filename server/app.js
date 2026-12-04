const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const session = require('express-session');
const config = require('./config');
const db = require('./db');
const { loadUser } = require('./middleware/auth');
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
app.use(express.json({ limit: '2mb' }));

function buildSessionStore() {
  if (config.isTest) return undefined; // default in-memory store is fine for tests
  const SqliteStore = require('better-sqlite3-session-store')(session);
  return new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } });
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

app.use('/api', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/locations', require('./routes/locations'));
app.use('/api/places', require('./routes/places'));
app.use('/api/activity', require('./routes/activity'));
app.use('/api/todos', require('./routes/todos'));
app.use('/api/device-types', require('./routes/deviceTypes'));
app.use('/api/devices', require('./routes/devices'));
app.use('/api', require('./routes/decommission'));
app.use('/api/maps', require('./routes/maps'));
app.use('/api/components', require('./routes/components'));

app.use('/api', notFoundHandler);
app.use(errorHandler);

module.exports = app;
