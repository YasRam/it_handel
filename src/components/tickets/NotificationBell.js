import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import './Tickets.css'; // the bell's styles (the rest of the helpdesk loads on demand)
import { listNotifications, markNotificationsRead } from '../../api/ticketApi';
import { formatDateTime } from './ticketUtils';

/** Text of a notification in the reader's language. */
export function notificationText(n, t) {
  const vars = {
    number: n.data?.number || '',
    title: n.data?.title || '',
    name: n.actor_name || t('tk.system'),
    status: n.data?.status ? t(`tk.status.${n.data.status}`) : '',
    decision: n.data?.decision ? t(`tk.approval.${n.data.decision}`) : '',
    into: n.data?.into || '',
    text: n.data?.text || '',
    kind: n.data?.request_kind ? t(`req.kind.${n.data.request_kind}`) : '',
  };
  return t(`notif.${n.kind}`, vars);
}

/**
 * Bell in the header: unread count, latest notifications, opens the ticket on click.
 * Calls onNew with the newest notification when new ones arrive (for a toast).
 */
function NotificationBell({ onOpenTicket, onOpenSection, onNew }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const lastId = useRef(null);
  const boxRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const d = await listNotifications();
      const newest = d.items[0];
      if (lastId.current !== null && newest && newest.id > lastId.current && !newest.read_at) onNew?.(notificationText(newest, t), newest);
      lastId.current = newest ? newest.id : 0;
      setData(d);
    } catch { /* offline or logged out */ }
  }, [onNew, t]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const pick = async (n) => {
    setOpen(false);
    if (!n.read_at) {
      await markNotificationsRead([n.id]).catch(() => {});
      load();
    }
    if (n.ticket_id) onOpenTicket(n.ticket_id);
    else if (n.kind === 'task_new') onOpenSection?.('todos');
    else if (n.kind.startsWith('request')) onOpenSection?.('pending-requests');
  };

  return (
    <div className="tk-bell" ref={boxRef}>
      <button
        type="button"
        className="tk-bell-btn"
        aria-expanded={open}
        aria-label={t('notif.title', { n: data.unread })}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1Z" /></svg>
        {data.unread > 0 && <span className="tk-bell-n">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="tk-bell-pop" role="dialog" aria-label={t('notif.heading')}>
          <div className="tk-card-head">
            <strong>{t('notif.heading')}</strong>
            {data.unread > 0 && (
              <button type="button" className="tk-link" onClick={async () => { await markNotificationsRead().catch(() => {}); load(); }}>{t('notif.markAll')}</button>
            )}
          </div>
          {data.items.length === 0 && <p className="tk-muted">{t('notif.none')}</p>}
          <ul>
            {data.items.map((n) => (
              <li key={n.id}>
                <button type="button" className={n.read_at ? '' : 'is-unread'} onClick={() => pick(n)}>
                  <span>{notificationText(n, t)}</span>
                  <span className="tk-muted">{formatDateTime(n.created_at, lang)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
