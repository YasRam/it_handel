/**
 * Test server for the end-to-end suite: the real API plus the production build of the frontend,
 * on one origin, with a fresh database and upload folder on every start.
 * Started automatically by Playwright (see playwright.config.js). Run `npm run build` first.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.E2E_PORT || 4100);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'it-handel-e2e-'));
process.env.NODE_ENV = 'development'; // demo users, non-secure cookies over http://localhost
process.env.PGLITE_DIR = path.join(tmp, 'pglite'); // fresh embedded Postgres
delete process.env.DATABASE_URL;
delete process.env.SUPABASE_URL;
process.env.SERVE_FRONTEND = 'false'; // served below
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
process.env.TRUST_PROXY = '1'; // lets the rate-limit test use its own client IP

const serverDir = path.join(__dirname, '..', 'server');
const express = require(path.join(serverDir, 'node_modules', 'express'));
const api = require(path.join(serverDir, 'app'));

const build = path.join(__dirname, '..', 'build');
if (!fs.existsSync(path.join(build, 'index.html'))) {
  console.error('No production build found. Run "npm run build" first.');
  process.exit(1);
}

const app = express();
app.use(api);
app.use(express.static(build));
app.get('*', (req, res) => res.sendFile(path.join(build, 'index.html')));
let server;
require(path.join(serverDir, 'db')).ready.then(() => {
  server = app.listen(PORT, () => console.log(`e2e server on http://localhost:${PORT} (data in ${tmp})`));
});

const stop = () => (server ? server.close.bind(server) : (cb) => cb())(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
});
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
