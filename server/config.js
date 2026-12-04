const crypto = require('crypto');
const os = require('os');
const path = require('path');

const env = process.env.NODE_ENV || 'development';
const isProduction = env === 'production';
const isTest = env === 'test';

function readSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (isProduction) {
    throw new Error('SESSION_SECRET must be set in production (use a long random string).');
  }
  // Dev/test: random per process. Sessions reset on restart, which is fine locally.
  return crypto.randomBytes(32).toString('hex');
}

function readOrigins() {
  const raw = process.env.ALLOWED_ORIGINS;
  if (raw) return raw.split(',').map((o) => o.trim()).filter(Boolean);
  return isProduction ? [] : ['http://localhost:3000'];
}

module.exports = {
  env,
  isProduction,
  isTest,
  port: parseInt(process.env.PORT, 10) || 3001,
  dbPath: isTest ? ':memory:' : (process.env.DB_PATH || path.join(__dirname, 'todos.db')),
  sessionSecret: readSessionSecret(),
  sessionMaxAgeMs: 24 * 60 * 60 * 1000,
  allowedOrigins: readOrigins(),
  // Number of reverse proxies in front of the app (needed for secure cookies + correct client IP).
  trustProxy: process.env.TRUST_PROXY ? parseInt(process.env.TRUST_PROXY, 10) : (isProduction ? 1 : 0),
  bcryptRounds: isTest ? 4 : 12,
  passwordMinLength: 8,
  loginRateLimit: { windowMs: 15 * 60 * 1000, max: 10 },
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
  maxMapImageBytes: 15 * 1024 * 1024,
};
