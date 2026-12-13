const crypto = require('crypto');
const os = require('os');
const path = require('path');

const env = process.env.NODE_ENV || 'development';
const isProduction = env === 'production';
const isTest = env === 'test';

// Supabase's Vercel integration fills these in by itself (no secret is typed by hand).
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || null;

function readSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  // Without SESSION_SECRET, derive one from a secret the host already holds (Supabase integration).
  const base = process.env.SUPABASE_JWT_SECRET || supabaseServiceKey;
  if (base) return crypto.createHmac('sha256', base).update('it_handel-session-secret-v1').digest('hex');
  if (isProduction) {
    throw new Error('SESSION_SECRET must be set in production (use a long random string).');
  }
  // Dev/test: random per process. Sessions reset on restart, which is fine locally.
  return crypto.randomBytes(32).toString('hex');
}

/** Upload size limit in bytes: the default, lowered by UPLOAD_LIMIT_MB or by the Vercel body limit. */
function uploadLimit(defaultMb) {
  const cap = Number(process.env.UPLOAD_LIMIT_MB) || (process.env.VERCEL ? 4 : defaultMb);
  return Math.min(defaultMb, cap) * 1024 * 1024;
}

function readDatabaseUrl() {
  // Tests use in-memory PGlite, or a throw-away Postgres given by TEST_DATABASE_URL (wiped on start).
  if (isTest) return process.env.TEST_DATABASE_URL || null;
  // DATABASE_URL, or POSTGRES_URL from Supabase's Vercel integration.
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
  if (isProduction && !url && process.env.ALLOW_LOCAL_DB !== 'true') {
    // Free hosts wipe the disk on every deploy: without a real database all data would be lost.
    throw new Error('DATABASE_URL must be set in production (Supabase connection string).');
  }
  return url;
}

function readOrigins() {
  const raw = process.env.ALLOWED_ORIGINS;
  const list = raw ? raw.split(',').map((o) => o.trim()).filter(Boolean) : (isProduction ? [] : ['http://localhost:3000']);
  // Render sets the site's own public URL; allow it so the app works without extra settings.
  if (process.env.RENDER_EXTERNAL_URL) list.push(process.env.RENDER_EXTERNAL_URL.replace(/\/$/, ''));
  // Vercel sets the production domain (without https://).
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) list.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  return list;
}

module.exports = {
  env,
  isProduction,
  isTest,
  port: parseInt(process.env.PORT, 10) || 3001,
  // Postgres connection (e.g. Supabase). Without it, an embedded Postgres (PGlite) is used:
  // in memory for tests, in server/data/pglite (or PGLITE_DIR) otherwise.
  databaseUrl: readDatabaseUrl(),
  pgliteDir: isTest ? null : (process.env.PGLITE_DIR || path.join(__dirname, 'data', 'pglite')),
  // Floor map drawings go to Supabase Storage when these are set, else to uploadsDir on disk.
  supabaseUrl: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || null,
  supabaseServiceKey,
  storageBucket: process.env.SUPABASE_BUCKET || 'floor-maps',
  // Optional e-mail for ticket notifications (SMTP).
  smtp: {
    host: process.env.SMTP_HOST || null,
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    user: process.env.SMTP_USER || null,
    pass: process.env.SMTP_PASS || null,
    from: process.env.MAIL_FROM || null,
  },
  // Shared secret for the inbound e-mail webhook (e-mail to ticket). Off when unset.
  inboundEmailToken: process.env.INBOUND_EMAIL_TOKEN || null,
  // Public address of the site, used in e-mail links. Render provides RENDER_EXTERNAL_URL.
  publicUrl: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/$/, '') || null,
  // On Vercel a request body can be at most 4.5 MB, so uploads are capped lower there (UPLOAD_LIMIT_MB overrides).
  maxAttachmentBytes: uploadLimit(10),
  // Serve the built React app from the API server (one service in production).
  serveFrontend: process.env.SERVE_FRONTEND ? process.env.SERVE_FRONTEND === 'true' : isProduction,
  sessionSecret: readSessionSecret(),
  sessionMaxAgeMs: 24 * 60 * 60 * 1000,
  allowedOrigins: readOrigins(),
  // Number of reverse proxies in front of the app (needed for secure cookies + correct client IP).
  trustProxy: process.env.TRUST_PROXY ? parseInt(process.env.TRUST_PROXY, 10) : (isProduction ? 1 : 0),
  bcryptRounds: isTest ? 4 : 12,
  passwordMinLength: 8,
  loginRateLimit: { windowMs: 15 * 60 * 1000, max: 10 },
  // A single account is locked for `minutes` after `maxFailures` wrong passwords in a row.
  accountLockout: { maxFailures: 5, minutes: 15 },
  passwordResetMinutes: 60,
  // Demo users (admin/admin123 ...) are only created outside production unless explicitly enabled.
  seedDemoUsers: process.env.SEED_DEMO_USERS
    ? process.env.SEED_DEMO_USERS === 'true'
    : !isProduction,
  initialAdminPassword: process.env.ADMIN_PASSWORD || null,
  // Only for the API test suite: requests without a session act as admin.
  testAutoLogin: isTest && process.env.TEST_AUTO_LOGIN === '1',
  maxBulkDevices: 5000,
  // Floor map drawings. Stored outside the web root and only served through an access-checked route.
  uploadsDir: isTest
    ? path.join(os.tmpdir(), `it-handel-test-uploads-${process.pid}`)
    : (process.env.UPLOADS_DIR || path.join(__dirname, 'uploads')),
  maxMapImageBytes: uploadLimit(15),
  // Serverless (Vercel): no long-running process, so background jobs run from requests and a daily cron.
  serverless: !!process.env.VERCEL,
  // Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Without it the daily cron is refused and the
  // helpdesk jobs still run from normal traffic.
  cronSecret: process.env.CRON_SECRET || null,
};
