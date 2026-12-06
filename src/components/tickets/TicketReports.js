import React, { useCallback, useEffect, useState } from 'react';
import { useI18n, typeLabel } from '../../i18n';
import { ticketReports } from '../../api/ticketApi';
import { deviceName } from './ticketUtils';

const fmt = (v, suffix = '') => (v === null || v === undefined ? '—' : `${v}${suffix}`);

/** Helpdesk numbers for a period: volume, speed, SLA, satisfaction, per technician and device. Exports to Excel. */
function TicketReports({ onError, locations }) {
  const { t, lang } = useI18n();
  const [days, setDays] = useState(30);
  const [locationId, setLocationId] = useState('');
  const [r, setR] = useState(null);

  const load = useCallback(() => ticketReports({ days, location_id: locationId }).then(setR).catch(onError), [days, locationId, onError]);
  useEffect(() => { load(); }, [load]);

  const label = (group, key) => {
    if (group === 'byStatus') return t(`tk.status.${key}`);
    if (group === 'byPriority') return t(`tk.priority.${key}`);
    if (group === 'byCategory') return t(`tk.cat.${key}`);
    if (group === 'byType') return t(`tk.type.${key}`);
    return key;
  };

  const exportExcel = async () => {
    try {
      const { default: writeExcelFile } = await import('write-excel-file/browser');
      const bold = (v) => ({ value: v, fontWeight: 'bold' });
      const cell = (v) => ({ value: v ?? '' });
      const summary = [
        [bold(t('rep.metric')), bold(t('rep.value'))],
        ...['created', 'resolved', 'open', 'overdue', 'avg_first_response_minutes', 'avg_resolve_hours', 'sla_response_pct', 'sla_resolve_pct', 'csat_avg', 'csat_count']
          .map((k) => [cell(t(`rep.k.${k}`)), cell(r.totals[k] === null ? '' : Number(r.totals[k]))]),
      ];
      const groups = ['byStatus', 'byPriority', 'byCategory', 'byType', 'byLocation'].flatMap((g) => [
        [bold(t(`rep.${g}`)), bold(t('rep.count'))],
        ...r[g].map((x) => [cell(label(g, x.key)), cell(x.count)]),
        [cell(''), cell('')],
      ]);
      const people = [
        ['name', 'open', 'resolved', 'avg_resolve_hours', 'csat_avg'].map((k) => bold(t(`rep.a.${k}`))),
        ...r.byAssignee.map((a) => [cell(a.name === '-' ? t('tk.unassigned') : a.name), cell(a.open), cell(a.resolved),
          cell(a.avg_resolve_hours === null ? '' : Number(a.avg_resolve_hours)), cell(a.csat_avg === null ? '' : Number(a.csat_avg))]),
      ];
      const perDay = [[bold(t('rep.date')), bold(t('rep.k.created')), bold(t('rep.k.resolved'))], ...r.perDay.map((d) => [cell(d.date), cell(d.created), cell(d.resolved)])];
      await writeExcelFile([summary, groups, people, perDay], {
        sheets: [t('rep.sheet.summary'), t('rep.sheet.groups'), t('rep.sheet.people'), t('rep.sheet.days')],
        fileName: `helpdesk-report-${days}d.xlsx`,
        rightToLeft: lang === 'ar',
      });
    } catch (err) {
      onError(err);
    }
  };

  if (!r) return <p className="tk-muted">{t('common.loading')}</p>;
  const k = r.totals;
  const maxDay = Math.max(1, ...r.perDay.map((d) => Math.max(d.created, d.resolved)));
  const bars = (g) => {
    const max = Math.max(1, ...r[g].map((x) => x.count));
    return (
      <section className="tk-card" key={g}>
        <h3>{t(`rep.${g}`)}</h3>
        {r[g].length === 0 && <p className="tk-muted">{t('rep.noData')}</p>}
        <ul className="tk-bars">
          {r[g].map((x) => (
            <li key={x.key}>
              <span className="tk-bar-label">{label(g, x.key)}</span>
              <span className="tk-bar"><span style={{ width: `${(x.count / max) * 100}%` }} /></span>
              <span className="tk-bar-n">{x.count}</span>
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return (
    <div className="tk-reports">
      <div className="tk-filters">
        <label className="tk-inline">{t('rep.period')}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t('rep.lastDays', { n: d })}</option>)}
          </select>
        </label>
        {locations.length > 1 && (
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} aria-label={t('tk.f.location')}>
            <option value="">{t('filter.allLocations')}</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <button type="button" className="tk-btn" onClick={exportExcel}>{t('tk.exportExcel')}</button>
      </div>

      <div className="tk-kpis">
        {[
          ['created', fmt(k.created)], ['resolved', fmt(k.resolved)], ['open', fmt(k.open)], ['overdue', fmt(k.overdue)],
          ['avg_first_response_minutes', fmt(k.avg_first_response_minutes)], ['avg_resolve_hours', fmt(k.avg_resolve_hours)],
          ['sla_response_pct', fmt(k.sla_response_pct, '%')], ['sla_resolve_pct', fmt(k.sla_resolve_pct, '%')],
          ['csat_avg', k.csat_count ? `${k.csat_avg} ★ (${k.csat_count})` : '—'],
        ].map(([key, value]) => (
          <div key={key} className={`tk-kpi${key === 'overdue' && k.overdue > 0 ? ' is-late' : ''}`}>
            <span className="tk-kpi-v" dir="ltr">{value}</span>
            <span className="tk-kpi-l">{t(`rep.k.${key}`)}</span>
          </div>
        ))}
      </div>

      <section className="tk-card">
        <h3>{t('rep.perDay')}</h3>
        <div className="tk-days" role="img" aria-label={t('rep.perDay')}>
          {r.perDay.map((d) => (
            <span key={d.date} className="tk-day" title={`${d.date}: ${d.created} / ${d.resolved}`}>
              <span className="tk-day-c" style={{ height: `${(d.created / maxDay) * 100}%` }} />
              <span className="tk-day-r" style={{ height: `${(d.resolved / maxDay) * 100}%` }} />
            </span>
          ))}
        </div>
        <p className="tk-legend"><span className="tk-dot is-c" />{t('rep.k.created')} <span className="tk-dot is-r" />{t('rep.k.resolved')}</p>
      </section>

      <div className="tk-grid">
        {['byStatus', 'byPriority', 'byCategory', 'byType', 'byLocation'].map(bars)}
      </div>

      <section className="tk-card">
        <h3>{t('rep.byAssignee')}</h3>
        <table className="tk-table">
          <thead><tr>{['name', 'open', 'resolved', 'avg_resolve_hours', 'csat_avg'].map((c) => <th key={c}>{t(`rep.a.${c}`)}</th>)}</tr></thead>
          <tbody>
            {r.byAssignee.map((a) => (
              <tr key={a.name}><td>{a.name === '-' ? t('tk.unassigned') : a.name}</td><td>{a.open}</td><td>{a.resolved}</td><td>{fmt(a.avg_resolve_hours)}</td><td>{fmt(a.csat_avg)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="tk-card">
        <h3>{t('rep.topDevices')}</h3>
        {r.topDevices.length === 0 && <p className="tk-muted">{t('rep.noData')}</p>}
        <ul className="tk-bars">
          {r.topDevices.map((d) => (
            <li key={d.device_id}><span className="tk-bar-label">{deviceName(d, (n) => typeLabel(t, n))}</span><span className="tk-bar-n">{d.count}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default TicketReports;
