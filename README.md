# TaskFlow – IT Asset & Task Management

A full-stack app for managing IT devices across company locations, with a Kanban task board and a
decommissioning workflow.

- **Locations → Places → Devices**: every device lives in a place (e.g. "Floor 1") inside a location (branch).
- **Task board**: Task / In Progress / Done columns with drag-and-drop. Users can also send *requests* to the IT team.
- **Decommissioning**: users request it, providers/admins approve or reject; approved devices move to the
  decommissioned list.
- **Arabic and English** interface (right-to-left in Arabic), switchable from the header.
- **Excel import/export** of devices, and an **activity log** for admins.
- **Floor maps**: upload the drawing of a place and pin its devices on it with icons. Devices are
  *main* (PC, laptop, server: specifications + detachable components), *dependent* (printers, scanners,
  cameras...: linked to the devices they serve) or *network* (router, switch, access point, internet
  point...: internet sources). Multi-select and drag to move, move devices between maps, per-map access,
  and export to **Excel, PDF or Word**.

## Roles

| Role | Can do |
|---|---|
| `admin` | Everything, in every location. Manages users and locations, sees the activity log, decommissions directly. |
| `provider` | IT staff for one location: manages devices, places and device types there, handles all user requests, approves/rejects decommission requests for their location. |
| `user` | Works in one location: tasks, devices and places there; sends requests and decommission requests. |
| `viewer` | Read-only access to their location. |

## Setup

```bash
npm install                # frontend (root)
cd server && npm install   # backend
```

### Run (development)

```bash
# Terminal 1 – backend on :3001
cd server && npm start

# Terminal 2 – frontend on :3000 (proxies /api to :3001)
npm start
```

In development, demo users are created on first run: `admin/admin123`, `provider/provider123`,
`user/user123`, `viewer/viewer123`.

### Run (production)

1. Copy `server/.env.example` and set at least `SESSION_SECRET` (a long random string).
2. Set `ADMIN_PASSWORD` for the first admin, or read the generated password from the first server log.
3. Serve the built frontend (`npm run build`) and the API over **HTTPS**. Session cookies are `Secure` in production.
4. Demo users are **not** created in production. If an old database still has demo passwords, the server prints a warning at startup.

## Floor maps

- Open the **Floor Maps** tab, click **Add map**, pick a place and upload its drawing (PNG, JPEG or WebP,
  up to 15 MB). Convert PDF drawings to images first.
- Access to a map = the location rule (viewers read, other roles in the map's location edit), unless an
  admin sets an explicit per-map permission under **Access** (this can also open a map to a user from
  another location). Viewers are always read-only.
- Drawings are stored in `server/uploads` (or `UPLOADS_DIR`), never committed, and only served to users
  who can see the map.

### Importing existing maps (private data)

Building layouts are sensitive, so they are **not** kept in this repository. A maps package is a `.zip`
with `data.json` and the drawings (for example the hospital plans prepared from the PDF). Import it
either way:

- **From the app (admin):** Floor Maps → **Import maps (.zip)**.
- **From the command line:** `cd server && npm run import:maps -- /path/to/package.zip` (a folder works
  too; the default is the git-ignored `server/seed-private/floor-maps`).

Each building becomes a location and each map a place with its devices. The whole package is checked
first (images by content, positions, device types, no paths outside the package, size limits) and
nothing is saved if anything is wrong. Importing the same package again skips maps that already exist.

## Security notes

- Passwords are hashed with **bcrypt**. Old SHA-256 hashes from earlier versions still work and are upgraded to bcrypt on the user's next login.
- Sessions are stored in SQLite, regenerated on login, and the user's role and location are re-read from the database on every request (role changes and deleted accounts apply immediately).
- Login is rate-limited (10 failed attempts / 15 min per IP).
- CORS only allows origins listed in `ALLOWED_ORIGINS`; security headers come from `helmet`.
- Unexpected errors return a generic message; details go to the server log.

## Project structure

```
server/
  index.js            start the HTTP server
  app.js              middleware + route mounting
  config.js           all environment-based settings
  db.js               SQLite connection, versioned migrations, seed data
  lib/                passwords, access checks, activity log, decommission logic, HTTP helpers
  middleware/         auth (loadUser / requireRole / requireWriter), error handler
  routes/             one file per resource (auth, users, locations, places, todos, devices, ...)
  tests/              API, role and security tests
src/                  React app (components, api clients, auth context)
```

### Database migrations

`server/db.js` keeps a list of migrations and tracks the applied version with `PRAGMA user_version`.
Each migration runs once, in a transaction; a failing migration stops the server instead of being ignored.
To change the schema, append a new function to the `migrations` array.

## Tech stack

- **Frontend:** React, @dnd-kit, read-excel-file / write-excel-file, jsPDF + html2canvas (PDF), docx (Word)
- **Backend:** Express, express-session, bcryptjs, helmet, express-rate-limit
- **Database:** SQLite (better-sqlite3), default file `server/todos.db` (not committed)

See [TESTING.md](TESTING.md) for the test suites.
