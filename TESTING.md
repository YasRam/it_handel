# Testing

Everything can be run with one command, locally or on GitHub:

```bash
npm install && (cd server && npm install)
npx playwright install chromium     # once, for the browser tests
npm run test:all                    # lint + backend + frontend + browser tests
```

On GitHub the same suite runs on every push and pull request, every Monday, and whenever you press
**Actions → Tests → Run workflow**. The browser-test report (with screenshots of every page in English
and Arabic, desktop and mobile) is attached to each run as `playwright-report`.

| Command | What it runs |
|---|---|
| `npm run lint` | ESLint on the app code, no warnings allowed |
| `cd server && TEST_DATABASE_URL=postgres://... npm run test:postgres` | The same backend tests on a real Postgres server (the driver used with Supabase). **Wipes that database.** CI runs this against a throw-away Postgres 16. |
| `npm run test:backend` | API, roles, security, floor maps and CSP tests (Node test runner + supertest, in-memory Postgres via PGlite) |
| `npm run test:frontend` | React tests with a mocked API, plus the language checks |
| `npm run test:e2e` | Builds the app and runs the browser tests (Playwright) against a fresh database |
| `npm run audit` | `npm audit` of production dependencies (high and critical) |

## Security

- **Backend** (`server/tests/security.test.js`, `maps.test.js`, `headers.test.js`, `roles.test.js`):
  bcrypt hashing and legacy-hash upgrade, weak passwords, session fixation, deleted/demoted users losing
  access, cross-location access for every role, bulk-import place injection, error-detail leaks, CORS,
  security headers and CSP; floor maps: image type checked by content (not name), size limit, random
  file names, drawings only served to users with access (other locations get 404), per-map grants,
  viewers can never edit, devices cannot be pulled in from another location, link and inventory rules.
- **Browser** (`e2e/security.spec.js`): unauthenticated API calls are refused, security headers and no
  `X-Powered-By`, HttpOnly + SameSite session cookie, generic login error, login rate limit, CORS for
  foreign origins, fake image upload refused, user text rendered as text (XSS), viewers read-only.
- **Dependencies**: `npm run audit` (also a CI job) checks the packages shipped to users and the
  server. Build-only tooling (react-scripts) is a dev dependency and is not part of the shipped app.

## Design

`e2e/design.spec.js`, for every tab, in English and Arabic, on desktop (1440px) and mobile (Pixel 7):

- accessibility with axe-core (WCAG 2 A/AA: contrast, labels, names, nesting...), no serious/critical issues;
- no horizontal scrolling (catches RTL and mobile layout bugs);
- every button at least 24×24 px (WCAG 2.2 target size);
- no JavaScript errors in the console;
- a full-page screenshot attached to the report for visual review.

## Language

- `src/i18n/i18n.test.js`: English and Arabic have exactly the same keys, no empty values, the same
  `{placeholders}`, Arabic values really are Arabic, every `t('key')` used in the code exists, and no
  component contains hard-coded English text.
- `e2e/language.spec.js`: switching to Arabic sets `dir="rtl"` and `lang="ar"` and is remembered;
  no tab shows English words or raw translation keys in Arabic, and no Arabic appears in English.
- `src/App.test.js` and `FloorMaps.test.js`: the app and the floor maps render in Arabic.

## Floor maps

- `server/tests/maps.test.js`: upload, visibility, access grants, bulk moves, moves between maps,
  specs / links / internet source validation, components, clean-up on delete.
- `server/tests/tickets.test.js`: helpdesk rules — who sees and edits tickets, SLA targets and pause,
  internal notes and attachments, resolve/close/reopen/rate, change approval, problems and merging,
  queues and reports, teams, SLA settings, saved replies, knowledge base, recurring maintenance,
  breach warnings, auto-close, e-mail to ticket and the move of old requests into tickets.
- `e2e/tickets.spec.js`: a user opens a ticket with a photo, support assigns it, writes an internal note and
  a reply and resolves it; the user is notified, cannot see the note, rates and confirms; a device on a
  floor map links to its tickets; knowledge base, reports and settings; Arabic.
- `e2e/floor-maps.spec.js`: the full workflow in a real browser — add a map, place devices, link a
  printer to the nearest PC, set specs and internet source, install and remove a component, box-select
  and drag several devices, undo, and download Excel, PDF and Word (also checked in Arabic).
