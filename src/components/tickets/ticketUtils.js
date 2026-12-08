import React from 'react';

export const TYPES = ['incident', 'service_request', 'problem', 'change'];
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const STATUSES = ['new', 'open', 'in_progress', 'pending', 'resolved', 'closed'];
export const OPEN_STATUSES = ['new', 'open', 'in_progress', 'pending'];
export const CATEGORIES = ['hardware', 'software', 'network', 'printer', 'account', 'email', 'access', 'maintenance', 'other'];

export const ticketNumber = (id) => `TK-${String(id).padStart(5, '0')}`;

/** Date and time in the reader's language. */
export function formatDateTime(value, lang) {
  if (!value) return '';
  const d = new Date(value);
  return d.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** "3h", "2d 4h", "45m": a short duration from minutes. */
export function shortDuration(minutes, t) {
  const m = Math.max(0, Math.round(Math.abs(minutes)));
  if (m < 60) return t('tk.dur.m', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? t('tk.dur.h', { n: h, m: m % 60 }) : t('tk.dur.hh', { n: h });
  return h % 24 ? t('tk.dur.d', { n: Math.floor(h / 24), h: h % 24 }) : t('tk.dur.dd', { n: Math.floor(h / 24) });
}

/**
 * SLA state of a ticket for the UI: which target is running (first response, then resolve),
 * how long is left or how late it is, or "paused" while waiting.
 */
export function slaState(ticket, now = Date.now()) {
  if (!OPEN_STATUSES.includes(ticket.status)) {
    if (ticket.resolved_at && ticket.due_resolve_at) {
      return { kind: new Date(ticket.resolved_at) <= new Date(ticket.due_resolve_at) ? 'met' : 'missed' };
    }
    return { kind: 'none' };
  }
  if (ticket.paused_at) return { kind: 'paused' };
  const target = !ticket.first_response_at && ticket.due_response_at ? 'response' : 'resolve';
  const due = target === 'response' ? ticket.due_response_at : ticket.due_resolve_at;
  if (!due) return { kind: 'none' };
  const minutes = (new Date(due).getTime() - now) / 60000;
  if (minutes < 0) return { kind: 'late', target, minutes };
  return { kind: minutes < 60 ? 'soon' : 'ok', target, minutes };
}

export function SlaBadge({ ticket, t }) {
  const s = slaState(ticket);
  if (s.kind === 'none') return null;
  if (s.kind === 'paused') return <span className="tk-sla is-paused">{t('tk.sla.paused')}</span>;
  if (s.kind === 'met') return <span className="tk-sla is-ok">{t('tk.sla.met')}</span>;
  if (s.kind === 'missed') return <span className="tk-sla is-late">{t('tk.sla.missed')}</span>;
  const what = t(`tk.sla.${s.target}`);
  return (
    <span className={`tk-sla is-${s.kind}`} title={what}>
      {s.kind === 'late'
        ? t('tk.sla.late', { time: shortDuration(s.minutes, t) })
        : t('tk.sla.left', { time: shortDuration(s.minutes, t) })}
    </span>
  );
}

export const StatusPill = ({ status, t }) => <span className={`tk-pill st-${status}`}>{t(`tk.status.${status}`)}</span>;
export const PriorityPill = ({ priority, t }) => <span className={`tk-pill pr-${priority}`}>{t(`tk.priority.${priority}`)}</span>;

/** Device name as shown everywhere: label, else type + serial. */
export function deviceName(d, typeLabelFn) {
  if (!d) return '';
  const type = typeLabelFn ? typeLabelFn(d.type || d.device_type) : (d.type || d.device_type);
  const label = d.label || d.device_label;
  const serial = d.serial_number || d.device_serial;
  return label || [type, serial].filter(Boolean).join(' · ');
}

/** Reads the uploaded files' total and rejects files over the limit before sending. */
export const MAX_FILE_MB = 10;
/** True when a file is over the server's limit (meta.maxUploadMb: lower on some hosts). */
export const filesTooBig = (files, mb = MAX_FILE_MB) => [...files].some((f) => f.size > mb * 1024 * 1024);
