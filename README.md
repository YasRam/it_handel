# Management – IT Asset & Task Management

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

The simplest free setup is below ("Deploy for free"). On your own server:

1. Copy `server/.env.example` and set at least `SESSION_SECRET` (a long random string) and `DATABASE_URL`.
2. Set `ADMIN_PASSWORD` for the first admin, or read the generated password from the first server log.
3. Run `npm run build`, then `cd server && npm start`: in production the server also serves the built app. Put it behind **HTTPS**; session cookies are `Secure` in production.
4. Demo users are **not** created in production. If an old database still has demo passwords, the server prints a warning at startup.

## Floor maps

- Open the **Floor Maps** tab, click **Add map**, pick a place and upload its drawing (PNG, JPEG or WebP,
  up to 15 MB). Convert PDF drawings to images first.
- Access to a map = the location rule (viewers read, other roles in the map's location edit), unless an
  admin sets an explicit per-map permission under **Access** (this can also open a map to a user from
  another location). Viewers are always read-only.
- Drawings are stored in `server/uploads` (or `UPLOADS_DIR`), never committed, and only served to users
  who can see the map.

## Helpdesk (tickets)

The **Helpdesk** tab is a full ticketing system linked to devices and floor maps.

- **Tickets**: number (`TK-00012`), title, description, type (incident, service request, problem, change),
  category, priority, status (new → open → in progress → waiting → resolved → closed), location, device,
  requester, assignee (admin or provider only), team, followers, links to a problem or change.
- **Who does what**: users open tickets for their own location and see the ones they requested or follow;
  they reply, attach files, confirm the fix (close), reopen within 30 days and rate the support (1–5).
  Admins and providers (support staff) see every ticket, assign, change any field, write **internal notes**
  that users never see, merge duplicates and delete (admins). Viewers read their location's tickets.
- **Queues**: all open, assigned to me, my teams, unassigned, overdue, waiting approval, following, done;
  search by title or number, filters, Excel export.
- **SLA**: first-response and resolve targets per priority (Settings). "Waiting" pauses the clock;
  overdue tickets are highlighted and the assignee (or team) is notified once.
- **Changes** need an admin's approval before work starts. **Problems** group related incidents.
- **Conversation** with attachments (images show inline, other files only download, 10 MB each),
  history of every change, saved replies with `{requester}` / `{ticket}`.
- **Floor maps**: devices with open tickets show a red count; the device panel has *Report a problem*
  and *View tickets*.
- **Knowledge base**: articles everyone can search; matching articles are suggested while a user types
  a new ticket's title.
- **Reports**: volume, first response and resolve time, SLA on-time %, satisfaction, per technician,
  per location and the devices with most tickets; Excel export.
- **Teams** route a location's new tickets; **recurring maintenance** opens tickets on a schedule.
  Resolved tickets close by themselves after 7 days.
- **Notifications** in the bell (top bar) for assignments, replies, status changes, approvals and SLA breaches.
- **E-mail (optional)**: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` to also send
  notifications by e-mail (users need an e-mail address, set by an admin under Users). For e-mail to
  ticket, point an inbound e-mail service (Brevo, Mailgun, Cloudflare Email Workers…) at
  `POST /api/tickets/inbound-email` with JSON `{from, subject, text}` and header `x-inbound-token` equal to
  `INBOUND_EMAIL_TOKEN`. Only senders who are users are accepted; `[TK-00012]` in the subject adds a reply.
- Old "request" tasks were moved into tickets automatically; the To-Do list is for internal tasks only.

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
- Sessions are stored in the database, regenerated on login, and the user's role and location are re-read from the database on every request (role changes and deleted accounts apply immediately).
- Login is rate-limited (10 failed attempts / 15 min per IP).
- CORS only allows origins listed in `ALLOWED_ORIGINS`; security headers come from `helmet`.
- Unexpected errors return a generic message; details go to the server log.

## Project structure

```
server/
  index.js            start the HTTP server
  app.js              middleware + route mounting
  config.js           all environment-based settings
  db.js               Postgres connection (Supabase or PGlite), versioned migrations, seed data
  lib/                passwords, access checks, activity log, decommission logic, HTTP helpers
  middleware/         auth (loadUser / requireRole / requireWriter), error handler
  routes/             one file per resource (auth, users, locations, places, todos, devices, ...)
  tests/              API, role and security tests
src/                  React app (components, api clients, auth context)
```

### Database

The app uses **Postgres**:
- **Production:** Supabase (set `DATABASE_URL`). Floor-map drawings go to a private Supabase Storage bucket
  (set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`); they are only served through the API after an access check.
- **Local development:** no setup needed. Without `DATABASE_URL` an embedded Postgres (PGlite) keeps its data in
  `server/data/pglite` (not committed) and drawings in `server/uploads`.
- **Tests:** in-memory PGlite, or a real Postgres with `TEST_DATABASE_URL=... npm run test:postgres` (wipes that database).

`server/db.js` keeps a list of migrations recorded in the `schema_migrations` table.
Each migration runs once, in a transaction; a failing migration stops the server instead of being ignored.
To change the schema, append a new entry to the `migrations` array (never edit one that was already applied).

## Deploy for free on Vercel (no credit card)

`vercel.json` and `api/index.js` run the whole API as one Vercel Function and serve the React build.
Data and drawings stay in Supabase (see below for getting the values).

1. vercel.com → sign in with GitHub → **Add New → Project** → import `it_handel`. Keep the detected settings
   (they come from `vercel.json`).
2. Environment variables: `DATABASE_URL` (Supabase **Session pooler** URI with your password),
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD`, a long random `SESSION_SECRET`, and a long
   random `CRON_SECRET` (Vercel sends it to the daily jobs call). Do not set `NODE_ENV`; Vercel sets it.
3. Deploy, open `https://<project>.vercel.app`, log in as `admin`.

Limits on Vercel's free (Hobby, non-commercial) plan: uploads are capped at 4 MB (map drawings, ticket files);
helpdesk jobs (SLA warnings, recurring maintenance, auto-close) run while people use the app, and once a day by cron.

## Deploy for free (Supabase + Render)

One Render web service runs the API and serves the React app; Supabase holds the data and the drawings.
Both free plans are enough for this app. Notes: the free Render service sleeps after ~15 minutes without
visits (the first visit after that takes about a minute), and Supabase pauses a free project after a week
with no activity (resume it from the Supabase dashboard).

1. **Supabase** (supabase.com → New project, region e.g. Frankfurt, keep the database password).
   - *Connect* → **Session pooler** → copy the URI and put your database password in it. This is `DATABASE_URL`.
     (Use the pooler, not the "direct" one: Render has no IPv6.)
   - *Project Settings → API*: copy the **Project URL** (`SUPABASE_URL`) and the **service_role** secret key
     (`SUPABASE_SERVICE_ROLE_KEY`). The service key is a full-access secret: only paste it into Render.
   - The tables and the private `floor-maps` bucket are created automatically on first start.
2. **Render** (render.com, sign in with GitHub) → *New → Blueprint* → pick this repository.
   It reads `render.yaml`; fill in the four secrets it asks for. `ADMIN_PASSWORD` is the first password of the
   `admin` account: use a long, unique one (it is only used when the database is empty).
3. Open the `https://<name>.onrender.com` address, log in as `admin`, and import the maps package
   (Floor Maps → Import maps) if you have one.

Demo accounts are never created in production, `SESSION_SECRET` is generated by Render, cookies are
HTTPS-only, and the server refuses to start in production without `DATABASE_URL` (so data cannot silently
end up on Render's temporary disk).

## Tech stack

- **Frontend:** React, @dnd-kit, read-excel-file / write-excel-file, jsPDF + html2canvas (PDF), docx (Word)
- **Backend:** Express, express-session, bcryptjs, helmet, express-rate-limit
- **Database:** Postgres (`pg`) — Supabase in production, PGlite (embedded Postgres) locally and in tests
- **Hosting:** Render (free web service) + Supabase (database and private file storage), see `render.yaml`

See [TESTING.md](TESTING.md) for the test suites.
