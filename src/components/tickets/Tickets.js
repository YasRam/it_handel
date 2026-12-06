import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n, translateError, typeLabel } from '../../i18n';
import { useAuth } from '../../context/AuthContext';
import { listTickets, ticketCounts, ticketMeta } from '../../api/ticketApi';
import { fetchLocations } from '../../api/locationApi';
import TicketDetail from './TicketDetail';
import NewTicketForm from './NewTicketForm';
import KnowledgeBase from './KnowledgeBase';
import TicketReports from './TicketReports';
import HelpdeskSettings from './HelpdeskSettings';
import {
  TYPES, PRIORITIES, STATUSES, CATEGORIES, StatusPill, PriorityPill, SlaBadge, formatDateTime, deviceName,
} from './ticketUtils';
import './Tickets.css';

const STAFF_QUEUES = ['open', 'mine', 'team', 'unassigned', 'overdue', 'pending_approval', 'watching', 'done', 'all'];
const USER_QUEUES = ['requested', 'watching', 'all'];

/**
 * Helpdesk page: ticket queues and list, ticket details, knowledge base, reports and settings.
 * `request` lets other screens open a ticket ({ ticketId }) or start one for a device ({ newFor: deviceId }).
 */
function Tickets({ onError, request, onRequestHandled, onChanged }) {
  const { t, lang } = useI18n();
  const { user, isAdmin, isProvider, isViewer } = useAuth();
  const staff = isAdmin || isProvider;
  const queues = staff ? STAFF_QUEUES : (isViewer ? ['all'] : USER_QUEUES);
  const [view, setView] = useState('list');
  const [queue, setQueue] = useState(queues[0]);
  const [filters, setFilters] = useState({ q: '', status: '', priority: '', category: '', type: '', location_id: '' });
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState({});
  const [meta, setMeta] = useState(null);
  const [locations, setLocations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [newTicket, setNewTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const fail = useCallback((err) => onError?.(translateError(t, err.message)), [onError, t]);

  const load = useCallback(async () => {
    try {
      const [list, c] = await Promise.all([listTickets({ queue, ...filters }), ticketCounts()]);
      setTickets(list);
      setCounts(c);
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  }, [queue, filters, fail]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    ticketMeta().then(setMeta).catch(fail);
    if (staff) fetchLocations().then(setLocations).catch(() => {});
  }, [staff, fail]);
  // Keep the list fresh while the page is open.
  useEffect(() => {
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  // Requests from other screens (notification click, map "report a problem").
  useEffect(() => {
    if (!request) return;
    setView('list');
    if (request.ticketId) setSelectedId(request.ticketId);
    if (request.newFor !== undefined) setNewTicket({ device_id: request.newFor || '' });
    if (request.deviceId) { setQueue('all'); setFilters((f) => ({ ...f, device_id: request.deviceId })); }
    onRequestHandled?.();
  }, [request, onRequestHandled]);

  const setFilter = (k) => (e) => { const { value } = e.target; setFilters((f) => ({ ...f, [k]: value })); };
  const hasFilters = Object.entries(filters).some(([, v]) => v);
  const refresh = () => { load(); onChanged?.(); };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const { default: writeExcelFile } = await import('write-excel-file/browser');
      const cols = ['number', 'title', 'status', 'priority', 'type', 'category', 'location', 'requester', 'assignee', 'device', 'created', 'resolved', 'overdue'];
      const header = cols.map((c) => ({ value: t(`tk.col.${c}`), fontWeight: 'bold' }));
      const rows = tickets.map((x) => [
        x.number, x.title, t(`tk.status.${x.status}`), t(`tk.priority.${x.priority}`), t(`tk.type.${x.type}`), t(`tk.cat.${x.category}`),
        x.location_name || '', x.requester_name || '', x.assignee_name || '', deviceName(x, (n) => typeLabel(t, n)),
        x.created_at ? new Date(x.created_at) : null, x.resolved_at ? new Date(x.resolved_at) : null, x.is_overdue ? t('common.yes') : '',
      ].map((v) => (v instanceof Date ? { type: Date, value: v, format: 'yyyy-mm-dd hh:mm' } : { value: v ?? '' })));
      await writeExcelFile([header, ...rows], { fileName: `tickets-${new Date().toISOString().slice(0, 10)}.xlsx`, rightToLeft: lang === 'ar' });
    } catch (err) {
      fail(err);
    } finally {
      setExporting(false);
    }
  };

  const subTabs = useMemo(() => ['list', 'kb', ...(staff ? ['reports', 'settings'] : [])], [staff]);

  return (
    <div className="tk">
      <div className="tk-subnav">
        <div className="tk-subnav-tabs" role="tablist" aria-label={t('tk.sections')}>
          {subTabs.map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'is-on' : ''} data-tk-view={v} onClick={() => setView(v)}>
              {t(`tk.view.${v}`)}
            </button>
          ))}
        </div>
        {!isViewer && view === 'list' && (
          <button type="button" className="add-btn tk-new" onClick={() => setNewTicket({})}>{t('tk.new')}</button>
        )}
      </div>

      {view === 'kb' && <KnowledgeBase onError={fail} />}
      {view === 'reports' && staff && <TicketReports onError={fail} locations={locations} />}
      {view === 'settings' && staff && <HelpdeskSettings onError={fail} locations={locations} meta={meta} onSaved={() => ticketMeta().then(setMeta).catch(() => {})} />}

      {view === 'list' && (
        <div className={`tk-layout${selectedId ? ' has-detail' : ''}`}>
          <nav className="tk-queues" aria-label={t('tk.queues')}>
            {queues.map((q) => (
              <button key={q} type="button" className={queue === q ? 'is-on' : ''} data-queue={q} onClick={() => { setQueue(q); setSelectedId(null); }}>
                <span>{t(`tk.queue.${q}`)}</span>
                {counts[q] > 0 && <span className={`tk-count${q === 'overdue' ? ' is-late' : ''}`}>{counts[q]}</span>}
              </button>
            ))}
          </nav>

          <section className="tk-main">
            <div className="tk-filters">
              <input type="search" value={filters.q} onChange={setFilter('q')} placeholder={t('tk.search')} aria-label={t('tk.search')} />
              <select value={filters.status} onChange={setFilter('status')} aria-label={t('tk.f.status')}>
                <option value="">{t('tk.f.anyStatus')}</option>
                {STATUSES.map((s) => <option key={s} value={s}>{t(`tk.status.${s}`)}</option>)}
              </select>
              <select value={filters.priority} onChange={setFilter('priority')} aria-label={t('tk.f.priority')}>
                <option value="">{t('tk.f.anyPriority')}</option>
                {PRIORITIES.map((s) => <option key={s} value={s}>{t(`tk.priority.${s}`)}</option>)}
              </select>
              <select value={filters.category} onChange={setFilter('category')} aria-label={t('tk.f.category')}>
                <option value="">{t('tk.f.anyCategory')}</option>
                {CATEGORIES.map((s) => <option key={s} value={s}>{t(`tk.cat.${s}`)}</option>)}
              </select>
              {staff && (
                <select value={filters.type} onChange={setFilter('type')} aria-label={t('tk.f.type')}>
                  <option value="">{t('tk.f.anyType')}</option>
                  {TYPES.map((s) => <option key={s} value={s}>{t(`tk.type.${s}`)}</option>)}
                </select>
              )}
              {staff && locations.length > 1 && (
                <select value={filters.location_id} onChange={setFilter('location_id')} aria-label={t('tk.f.location')}>
                  <option value="">{t('filter.allLocations')}</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              )}
              {hasFilters && (
                <button type="button" className="tk-link" onClick={() => setFilters({ q: '', status: '', priority: '', category: '', type: '', location_id: '' })}>
                  {t('tk.f.clear')}
                </button>
              )}
              {staff && tickets.length > 0 && (
                <button type="button" className="tk-btn" onClick={exportExcel} disabled={exporting}>{t('tk.exportExcel')}</button>
              )}
            </div>

            {loading && <p className="tk-muted">{t('common.loading')}</p>}
            {!loading && tickets.length === 0 && <p className="tk-empty">{t('tk.none')}</p>}
            {tickets.length > 0 && (
              <ul className="tk-list" aria-label={t('tk.list')}>
                {tickets.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      className={`tk-row${selectedId === x.id ? ' is-sel' : ''}${x.is_overdue ? ' is-overdue' : ''}`}
                      onClick={() => setSelectedId(x.id)}
                      aria-current={selectedId === x.id}
                      data-ticket={x.id}
                    >
                      <span className="tk-row-top">
                        <span className="tk-num" dir="ltr">{x.number}</span>
                        <StatusPill status={x.status} t={t} />
                        <PriorityPill priority={x.priority} t={t} />
                        {x.type !== 'incident' && <span className="tk-tag">{t(`tk.type.${x.type}`)}</span>}
                        <SlaBadge ticket={x} t={t} />
                      </span>
                      <span className="tk-row-title">{x.title}</span>
                      <span className="tk-row-meta">
                        <span>{t(`tk.cat.${x.category}`)}</span>
                        {x.location_name && <span>{x.location_name}</span>}
                        {x.device_id && <span>{deviceName(x, (n) => typeLabel(t, n))}</span>}
                        <span>{x.assignee_name ? t('tk.assignedTo', { name: x.assignee_name }) : t('tk.unassigned')}</span>
                        <span>{formatDateTime(x.updated_at, lang)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {selectedId && (
            <section className="tk-detail-wrap">
              <TicketDetail
                key={selectedId}
                id={selectedId}
                meta={meta}
                locations={locations}
                currentUser={user}
                onClose={() => setSelectedId(null)}
                onOpen={(id) => setSelectedId(id)}
                onChanged={refresh}
                onDeleted={() => { setSelectedId(null); refresh(); }}
                onError={fail}
              />
            </section>
          )}
        </div>
      )}

      {newTicket && (
        <NewTicketForm
          initial={newTicket}
          meta={meta}
          locations={locations}
          onClose={() => setNewTicket(null)}
          onCreated={(ticket) => { setNewTicket(null); setView('list'); setSelectedId(ticket.id); refresh(); }}
          onError={fail}
        />
      )}
    </div>
  );
}

export default Tickets;
