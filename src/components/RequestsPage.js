import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchRequests, fetchTransferTargets, createRequest, decideRequest, cancelRequest } from '../api/requestApi';
import { fetchDevices, requestDecommissioning } from '../api/deviceApi';
import { fetchLocations } from '../api/locationApi';
import { useAuth } from '../context/AuthContext';
import { useI18n, typeLabel } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

const KINDS = ['purchase', 'upgrade', 'transfer', 'decommission'];
const emptyForm = { kind: 'purchase', location_id: '', device_id: '', target_place_id: '', title: '', quantity: '', estimated_cost: '', details: '', condition: '' };

/**
 * All requests that need approval in one place: buying, upgrading, moving and decommissioning.
 * Everyone sees their own requests; approvers also see (and decide) the ones in their locations.
 */
function RequestsPage({ onError }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [rows, setRows] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [devices, setDevices] = useState([]);
  const [locations, setLocations] = useState([]);
  const [targets, setTargets] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      setRows(await fetchRequests(showAll));
    } catch (e) {
      onError?.(e.message);
    } finally {
      setLoading(false);
    }
  }, [showAll, onError]);
  useEffect(() => { load(); }, [load]);

  const openForm = async () => {
    setForm(emptyForm);
    setMessage('');
    try {
      const [d, l, p] = await Promise.all([fetchDevices().catch(() => []), fetchLocations(), fetchTransferTargets()]);
      setDevices(d);
      setLocations(l.filter((x) => can('requests.create', x.id)));
      setTargets(p);
    } catch (e) {
      onError?.(e.message);
    }
  };

  const deviceName = (d) => [typeLabel(t, d.type), d.model, d.serial_number && `(${d.serial_number})`].filter(Boolean).join(' ');
  const requestable = devices.filter((d) => can('requests.create', d.location_id));
  const set = (k) => (e) => { const { value } = e.target; setForm((f) => ({ ...f, [k]: value })); };

  const submit = async (e) => {
    e.preventDefault();
    try {
      setBusy(true);
      if (form.kind === 'decommission') {
        await requestDecommissioning(Number(form.device_id), {
          technical_condition: form.condition,
          reason_for_decommissioning: form.title,
          decommissioning_date: new Date().toISOString().slice(0, 10),
        });
      } else {
        await createRequest({
          kind: form.kind,
          location_id: form.kind === 'purchase' ? Number(form.location_id) : undefined,
          device_id: form.kind !== 'purchase' ? Number(form.device_id) : undefined,
          target_place_id: form.kind === 'transfer' ? Number(form.target_place_id) : undefined,
          title: form.title,
          quantity: form.kind === 'purchase' ? form.quantity : undefined,
          estimated_cost: form.kind === 'purchase' ? form.estimated_cost : undefined,
          details: form.details,
        });
      }
      setForm(null);
      setMessage(t('req.sent'));
      await load();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (r, approve) => {
    const note = window.prompt(approve ? t('req.approveNote') : t('req.rejectNote'), '');
    if (note === null) return;
    try {
      await decideRequest(r.kind, r.id, approve, note);
      setMessage(approve ? t('req.approved') : t('req.rejected'));
      await load();
    } catch (e) {
      onError?.(e.message);
    }
  };

  const cancel = async (r) => {
    if (!window.confirm(t('req.confirmCancel'))) return;
    try {
      await cancelRequest(r.kind, r.id);
      await load();
    } catch (e) {
      onError?.(e.message);
    }
  };

  const fmt = (v) => (v ? new Date(v).toLocaleDateString(lang === 'ar' ? 'ar-EG' : undefined) : '—');
  const what = (r) => {
    const device = r.device_type ? [typeLabel(t, r.device_type), r.device_model, r.device_serial && `(${r.device_serial})`].filter(Boolean).join(' ') : '';
    if (r.kind === 'transfer') return `${device} → ${[r.target_location_name, r.target_place_name].filter(Boolean).join(' — ')}`;
    if (r.kind === 'purchase') return `${r.title}${r.quantity ? ` × ${r.quantity}` : ''}`;
    return [r.title, device].filter(Boolean).join(' · ');
  };
  const columns = useMemo(() => ({
    kind: (r) => t(`req.kind.${r.kind}`),
    what,
    location: (r) => r.location_name,
    by: (r) => r.requested_by_name,
    date: (r) => r.created_at,
    status: (r) => t(`req.status.${r.status}`),
  }), [t]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useTableView(rows, columns);

  if (loading) return <p className="empty-message">{t('common.loading')}</p>;

  return (
    <div className="requests-page">
      <p className="users-subtitle">{t('req.subtitle')}</p>
      {message && <p className="req-message" role="status">{message}</p>}

      {form ? (
        <form className="type-form" onSubmit={submit}>
          <h4>{t('req.new')}</h4>
          <div className="form-row">
            <label>{t('req.kind')}
              <select value={form.kind} onChange={set('kind')}>
                {KINDS.map((k) => <option key={k} value={k}>{t(`req.kind.${k}`)}</option>)}
              </select>
            </label>
            {form.kind === 'purchase' ? (
              <label>{t('common.location')}
                <select value={form.location_id} onChange={set('location_id')} required>
                  <option value="">{t('common.choose')}</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
            ) : (
              <label>{t('req.device')}
                <select value={form.device_id} onChange={set('device_id')} required>
                  <option value="">{t('common.choose')}</option>
                  {requestable.map((d) => <option key={d.id} value={d.id}>{deviceName(d)} — {d.location_name} {d.place_name ? `/ ${d.place_name}` : ''}</option>)}
                </select>
              </label>
            )}
            {form.kind === 'transfer' && (
              <label>{t('req.target')}
                <select value={form.target_place_id} onChange={set('target_place_id')} required>
                  <option value="">{t('common.choose')}</option>
                  {targets.map((p) => <option key={p.id} value={p.id}>{p.location_name} — {p.name}</option>)}
                </select>
              </label>
            )}
          </div>
          {form.kind !== 'transfer' && (
            <div className="form-row">
              <label>{form.kind === 'decommission' ? t('decom.reasonShort') : t('req.title')}
                <input value={form.title} onChange={set('title')} maxLength={200} required placeholder={t(`req.titleHint.${form.kind}`)} />
              </label>
              {form.kind === 'purchase' && (
                <>
                  <label>{t('req.quantity')}<input type="number" min="1" step="1" value={form.quantity} onChange={set('quantity')} /></label>
                  <label>{t('req.cost')}<input type="number" min="0" step="any" value={form.estimated_cost} onChange={set('estimated_cost')} /></label>
                </>
              )}
              {form.kind === 'decommission' && (
                <label>{t('decom.condition')}<input value={form.condition} onChange={set('condition')} maxLength={1000} required /></label>
              )}
            </div>
          )}
          {form.kind !== 'decommission' && (
            <label className="form-full">{t('req.details')}
              <textarea value={form.details} onChange={set('details')} rows={3} maxLength={2000} />
            </label>
          )}
          <div className="form-actions">
            <button type="submit" className="add-btn" disabled={busy}>{busy ? t('common.saving') : t('req.send')}</button>
            <button type="button" className="cancel-btn" onClick={() => setForm(null)} disabled={busy}>{t('common.cancel')}</button>
          </div>
        </form>
      ) : (
        can('requests.create') && <button type="button" className="add-btn" onClick={openForm}>+ {t('req.new')}</button>
      )}

      <div className="req-filter" role="group" aria-label={t('req.show')}>
        <button type="button" className="cancel-btn" aria-pressed={!showAll} onClick={() => setShowAll(false)}>{t('req.pendingOnly')}</button>
        <button type="button" className="cancel-btn" aria-pressed={showAll} onClick={() => setShowAll(true)}>{t('req.all')}</button>
      </div>

      {rows.length === 0 ? (
        <p className="empty-message">{showAll ? t('req.none') : t('req.nonePending')}</p>
      ) : (
        <>
          <TableSearch view={view} />
          <div className="users-table-wrapper">
            <table className="device-types-table requests-table">
              <thead>
                <tr>
                  <SortTh view={view} col="kind">{t('req.kind')}</SortTh>
                  <SortTh view={view} col="what">{t('req.what')}</SortTh>
                  <SortTh view={view} col="location">{t('common.location')}</SortTh>
                  <SortTh view={view} col="by">{t('decom.requestedBy')}</SortTh>
                  <SortTh view={view} col="date">{t('common.date')}</SortTh>
                  <SortTh view={view} col="status">{t('req.status')}</SortTh>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <tr key={`${r.kind}-${r.id}`}>
                    <td><span className={`req-kind req-${r.kind}`}>{t(`req.kind.${r.kind}`)}</span></td>
                    <td>
                      {what(r)}
                      {r.details && <small className="req-details">{r.details}</small>}
                      {r.estimated_cost !== null && r.estimated_cost !== undefined && <small className="req-details">{t('req.cost')}: {r.estimated_cost}</small>}
                    </td>
                    <td>{r.location_name || '—'}</td>
                    <td>{r.requested_by_name || '—'}</td>
                    <td>{fmt(r.created_at)}</td>
                    <td>
                      <span className={`req-status req-st-${r.status}`}>{t(`req.status.${r.status}`)}</span>
                      {r.decision_note && <small className="req-details">{r.decision_note}</small>}
                    </td>
                    <td>
                      {r.can_decide && (
                        <>
                          <button type="button" className="add-btn" onClick={() => decide(r, true)}>{t('decom.approve')}</button>{' '}
                          <button type="button" className="delete-btn-small" onClick={() => decide(r, false)}>{t('decom.reject')}</button>
                        </>
                      )}
                      {r.can_cancel && <button type="button" className="cancel-btn" onClick={() => cancel(r)}>{t('req.cancel')}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export default RequestsPage;
