// Language checks that run without a browser: both dictionaries are complete and consistent,
// and no component shows hard-coded English text.
import fs from 'fs';
import path from 'path';
import en from './en';
import ar from './ar';
import errors from './errors';
import { makeT, typeLabel, translateError } from '.';

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
// Values that are the same in both languages on purpose.
const SAME_IN_BOTH = new Set(['app.title', 'login.title', 'type.ups', 'type.dvr/nvr']);

describe('translation dictionaries', () => {
  it('Arabic has every English key and nothing extra', () => {
    expect(Object.keys(en).filter((k) => !(k in ar))).toEqual([]);
    expect(Object.keys(ar).filter((k) => !(k in en))).toEqual([]);
  });

  it('no empty strings', () => {
    expect(Object.entries(en).filter(([, v]) => !String(v).trim()).map(([k]) => k)).toEqual([]);
    expect(Object.entries(ar).filter(([, v]) => !String(v).trim()).map(([k]) => k)).toEqual([]);
  });

  it('placeholders like {name} match in both languages', () => {
    const bad = Object.keys(en).filter((k) => JSON.stringify(placeholders(en[k])) !== JSON.stringify(placeholders(ar[k])));
    expect(bad).toEqual([]);
  });

  it('Arabic strings are really translated (contain Arabic letters)', () => {
    const untranslated = Object.entries(ar)
      .filter(([k, v]) => !SAME_IN_BOTH.has(k) && k !== 'lang.code' && !/[؀-ۿ]/.test(v))
      .map(([k]) => k);
    expect(untranslated).toEqual([]);
  });

  it('English strings contain no Arabic', () => {
    expect(Object.entries(en).filter(([, v]) => /[؀-ۿ]/.test(v)).map(([k]) => k)).toEqual([]);
  });

  it('every API error translation is Arabic', () => {
    expect(Object.entries(errors.ar).filter(([, v]) => !/[؀-ۿ]/.test(v))).toEqual([]);
  });
});

describe('translator', () => {
  it('fills placeholders and falls back to English, then to the key', () => {
    const t = makeT('ar');
    expect(t('maps.selectedCount', { n: 3 })).toBe('3 أجهزة محددة');
    expect(makeT('xx')('common.save')).toBe('Save');
    expect(t('no.such.key')).toBe('no.such.key');
  });

  it('translates device types and keeps unknown custom types as typed', () => {
    expect(typeLabel(makeT('ar'), 'printer & scanner')).toBe('طابعة وسكانر');
    expect(typeLabel(makeT('ar'), 'kiosk')).toBe('kiosk');
  });

  it('translates known API errors only in Arabic', () => {
    expect(translateError(makeT('ar'), 'Invalid username or password')).toBe('اسم المستخدم أو كلمة المرور غير صحيحة');
    expect(translateError(makeT('en'), 'Invalid username or password')).toBe('Invalid username or password');
    expect(translateError(makeT('ar'), 'Something new')).toBe('Something new');
  });
});

describe('every key used in the code exists', () => {
  const srcDir = path.join(__dirname, '..');
  const files = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.js$/.test(e.name) && !/\.test\.js$/.test(e.name) && !p.includes(`${path.sep}i18n${path.sep}`)) files.push(p);
  });
  walk(srcDir);

  it('static t("...") keys are defined', () => {
    const missing = [];
    files.forEach((f) => {
      const code = fs.readFileSync(f, 'utf8');
      for (const m of code.matchAll(/\bt\(\s*'([a-z][\w.&/ -]*)'/g)) {
        if (!(m[1] in en)) missing.push(`${path.relative(srcDir, f)}: ${m[1]}`);
      }
    });
    expect(missing).toEqual([]);
  });

  it('dynamic key families have entries for every value', () => {
    const families = {
      status: ['active', 'inactive', 'maintenance'],
      net: ['cable', 'wifi', 'none'],
      perm: ['none', 'view', 'edit'],
      role: ['admin', 'provider', 'user', 'viewer'],
      category: ['main', 'dependent', 'network', 'other'],
      component: ['internal', 'external'],
      'todo.col': ['task', 'in_progress', 'done'],
      // Every action/entity the server writes to the activity log (server/routes/*.js).
      'activity.action': ['create', 'update', 'delete', 'move', 'decommission', 'install', 'uninstall', 'import', 'request_decommission', 'reject_decommission'],
      'activity.entity': ['todo', 'device', 'user', 'place', 'location', 'floor_map', 'floor_map_access', 'component'],
      'excel.col': ['type', 'model', 'serial_number', 'user', 'status', 'location', 'purchase_date', 'notes'],
      // Helpdesk values the server sends (server/lib/tickets.js) and the notification kinds it stores.
      'tk.status': ['new', 'open', 'in_progress', 'pending', 'resolved', 'closed'],
      'tk.priority': ['low', 'medium', 'high', 'urgent'],
      'tk.type': ['incident', 'service_request', 'problem', 'change'],
      'tk.cat': ['hardware', 'software', 'network', 'printer', 'account', 'email', 'access', 'maintenance', 'other'],
      'tk.source': ['portal', 'staff', 'email', 'recurring'],
      'tk.approval': ['pending', 'approved', 'rejected'],
      'tk.queue': ['open', 'mine', 'team', 'unassigned', 'overdue', 'pending_approval', 'watching', 'done', 'all', 'requested'],
      'tk.field': ['title', 'description', 'resolution', 'status', 'priority', 'category', 'type', 'assignee_id', 'team_id', 'location_id', 'device_id', 'requester_id', 'parent_id', 'approval_status'],
      notif: ['new_ticket', 'assigned', 'comment', 'note', 'status', 'approval', 'approval_result', 'overdue', 'merged'],
    };
    const missing = Object.entries(families).flatMap(([p, values]) => values.map((v) => `${p}.${v}`)).filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });

  it('every action and entity the server logs has a translation', () => {
    const routes = path.join(srcDir, '..', 'server', 'routes');
    const found = new Set(['activity.action.install', 'activity.action.uninstall']); // computed in components.js
    fs.readdirSync(routes).forEach((f) => {
      const code = fs.readFileSync(path.join(routes, f), 'utf8');
      for (const m of code.matchAll(/logActivity\([^,]+,\s*'([a-z_]+)',\s*'([a-z_]+)'/g)) {
        found.add(`activity.action.${m[1]}`);
        found.add(`activity.entity.${m[2]}`);
      }
      for (const m of code.matchAll(/logActivity\([^,]+,\s*\w+,\s*'([a-z_]+)'/g)) found.add(`activity.entity.${m[1]}`);
    });
    expect([...found].filter((k) => !(k in en))).toEqual([]);
  });

  it('components do not contain hard-coded English UI text', () => {
    // JSX text between tags, and literal user-facing attributes.
    const textNode = />\s*([A-Za-z][A-Za-z ,.'!?&-]{2,})\s*</g;
    const attr = /\b(placeholder|aria-label|title|alt)="([^"]*[A-Za-z]{2,}[^"]*)"/g;
    const offenders = [];
    files.filter((f) => f.includes(`${path.sep}components${path.sep}`) || f.endsWith('App.js')).forEach((f) => {
      const code = fs.readFileSync(f, 'utf8');
      for (const m of code.matchAll(textNode)) offenders.push(`${path.basename(f)}: >${m[1].trim()}<`);
      for (const m of code.matchAll(attr)) offenders.push(`${path.basename(f)}: ${m[1]}="${m[2]}"`);
    });
    // Brand / file-format names, keyboard shortcuts and sample values are the same in every language.
    const allowed = /^\w+\.js: (>(Excel|PDF|Word)<|title="Ctrl\+Z"|placeholder="8GB DDR4")$/;
    expect(offenders.filter((o) => !allowed.test(o))).toEqual([]);
  });
});
