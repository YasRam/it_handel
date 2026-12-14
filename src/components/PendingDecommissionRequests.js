import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchDecommissionRequests, approveDecommissionRequest, rejectDecommissionRequest } from '../api/deviceApi';
import { useI18n, typeLabel } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

function PendingDecommissionRequests({ onError, onApproved }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const { t, lang } = useI18n();
  const columns = useMemo(() => ({
    device: (r) => [typeLabel(t, r.type), r.model, r.serial_number].filter(Boolean).join(' - '),
    by: (r) => r.requested_by_name || r.requested_by,
    condition: (r) => r.technical_condition,
    reason: (r) => r.reason_for_decommissioning,
    date: (r) => r.decommissioning_date,
  }), [t]);
  const view = useTableView(requests, columns);

  const load = useCallback(async () => {
    try {
      const data = await fetchDecommissionRequests();
      setRequests(data);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const handleApprove = async (id) => {
    try {
      await approveDecommissionRequest(id);
      setRequests((prev) => prev.filter((r) => r.id !== id));
      onApproved?.();
    } catch (err) {
      onError?.(err.message);
    }
  };

  const handleReject = async (id) => {
    try {
      await rejectDecommissionRequest(id);
      setRequests((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      onError?.(err.message);
    }
  };

  const formatDate = (d) => {
    if (!d) return '—';
    try {
      return new Date(d).toLocaleDateString(lang === 'ar' ? 'ar-EG' : undefined);
    } catch {
      return d;
    }
  };

  if (loading) return <p className="empty-message">{t('common.loading')}</p>;
  if (requests.length === 0) return <p className="empty-message">{t('decom.noPending')}</p>;

  return (
    <div className="pending-requests">
      <TableSearch view={view} />
      <table className="device-types-table device-table">
        <thead>
          <tr>
            <SortTh view={view} col="device">{t('decom.device')}</SortTh>
            <SortTh view={view} col="by">{t('decom.requestedBy')}</SortTh>
            <SortTh view={view} col="condition">{t('decom.condition')}</SortTh>
            <SortTh view={view} col="reason">{t('decom.reasonShort')}</SortTh>
            <SortTh view={view} col="date">{t('common.date')}</SortTh>
            <th>{t('common.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((r) => (
            <tr key={r.id}>
              <td>{[typeLabel(t, r.type), r.model, r.serial_number].filter(Boolean).join(' - ') || '—'}</td>
              <td>{r.requested_by_name || r.requested_by}</td>
              <td>{r.technical_condition || '—'}</td>
              <td>{r.reason_for_decommissioning || '—'}</td>
              <td>{formatDate(r.decommissioning_date)}</td>
              <td>
                <button
                  type="button"
                  className="add-btn"
                  onClick={() => handleApprove(r.id)}
                >
                  {t('decom.approve')}
                </button>{' '}
                <button
                  type="button"
                  className="cancel-btn"
                  onClick={() => handleReject(r.id)}
                >
                  {t('decom.reject')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default PendingDecommissionRequests;
