# Testing

## Backend (`server/tests/`)

```bash
cd server
npm test
```

The test files set `NODE_ENV=test` themselves, so no extra setup is needed on Windows, macOS or Linux.
Each file runs in its own process against a fresh **in-memory** SQLite database, using
**supertest** and Node's built-in test runner.

| File | What it covers |
|---|---|
| `api.test.js` | CRUD behaviour of every endpoint (todos, devices, device types, ...). Runs as an admin via `TEST_AUTO_LOGIN=1`, which only works when `NODE_ENV=test`. |
| `roles.test.js` | What each role (admin, provider, user, viewer) can and cannot do, location filtering, cross-location access. Logs in with the demo users. |
| `security.test.js` | Regression tests for the security hardening: bcrypt hashing and legacy-hash upgrade, weak-password rejection, session fixation, deleted/demoted users losing access, cross-location decommission approval, bulk-import place injection, atomic decommissioning, error-detail leaks, CORS and security headers. |

## Frontend (`src/App.test.js`)

```bash
npm test -- --watchAll=false
```

Uses React Testing Library and Jest with a mocked `fetch`: loading and error states, adding, moving
and deleting todos, and the main layout.

## Everything

```bash
npm run test:all
```
