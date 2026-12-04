import React, { useState, useEffect, useCallback } from 'react';
import { fetchDecommissionRequests, approveDecommissionRequest, rejectDecommissionRequest } from '../api/deviceApi';

function PendingDecommissionRequests({ onError, onApproved }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);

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
      return new Date(d).toLocaleDateString();
    } catch {
      return d;
    }
  };

  if (loading) return <p className="empty-message">Loading...</p>;
  if (requests.length === 0) return <p className="empty-message">No pending decommission requests.</p>;

  return (
    <div className="pending-requests">
      <table className="device-types-table device-table">
        <thead>
          <tr>
            <th>Device</th>
            <th>Requested By</th>
            <th>Technical Condition</th>
            <th>Reason</th>
            <th>Date</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id}>
              <td>{[r.type, r.model, r.serial_number].filter(Boolean).join(' - ') || '—'}</td>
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
                  Approve
                </button>{' '}
                <button
                  type="button"
                  className="cancel-btn"
                  onClick={() => handleReject(r.id)}
                >
                  Reject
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
