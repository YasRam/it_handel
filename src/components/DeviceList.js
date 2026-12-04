import React, { useState } from 'react';

const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];

function DeviceList({ devices, onEdit, onDelete, onDecommission, onMovePlace, onStatusChange, isEmptyFilter = false, canDelete = true, decommissionLabel = 'Decommission', places = [], locations = [] }) {
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [movingDeviceId, setMovingDeviceId] = useState(null);

  const toggleExpanded = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (devices.length === 0) {
    return (
      <p className="empty-message">
        {isEmptyFilter ? 'No devices match the current filters.' : 'No devices yet. Add one above!'}
      </p>
    );
  }

  const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleDateString();
    } catch {
      return dateStr;
    }
  };

  const statusClass = (status) => {
    if (status === 'active') return 'status-active';
    if (status === 'maintenance') return 'status-maintenance';
    if (status === 'decommissioned') return 'status-decommissioned';
    return 'status-inactive';
  };

  const displayLabel = (device) => {
    const parts = [device.type];
    if (device.model) parts.push(device.model);
    if (device.serial_number) parts.push(`(${device.serial_number})`);
    return parts.join(' ');
  };

  const StatusControl = ({ device }) => {
    if (onStatusChange) {
      return (
        <select
          className={`status-select ${statusClass(device.status)}`}
          value={device.status}
          onChange={(e) => onStatusChange(device, e.target.value)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Change status for ${displayLabel(device)}`}
        >
          {DEVICE_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      );
    }
    return (
      <span className={`status-badge ${statusClass(device.status)}`}>
        {device.status}
      </span>
    );
  };

  const DeviceCard = ({ device }) => {
    const isExpanded = expandedIds.has(device.id);
    return (
      <div className={`device-card ${isExpanded ? 'device-card-expanded' : ''}`}>
        <button
          type="button"
          className="device-card-header device-card-toggle"
          onClick={() => toggleExpanded(device.id)}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? 'Collapse device details' : 'Expand device details'}
        >
          <span className="device-card-type">{device.type}</span>
          <StatusControl device={device} />
          <span className="device-card-chevron" aria-hidden>{isExpanded ? '▼' : '▶'}</span>
        </button>
        <div className="device-card-body">
          <dl className="device-card-details">
            <div><dt>User</dt><dd>{device.user || '—'}</dd></div>
            <div><dt>Model</dt><dd>{device.model || '—'}</dd></div>
            <div><dt>Serial</dt><dd>{device.serial_number || '—'}</dd></div>
            <div><dt>Place</dt><dd>{device.place_name ? `${device.location_name || ''} — ${device.place_name}` : (device.location || '—')}</dd></div>
            <div><dt>Purchase</dt><dd>{formatDate(device.purchase_date)}</dd></div>
          </dl>
          <div className="device-actions" onClick={(e) => e.stopPropagation()}>
            {onEdit && (
              <button
                type="button"
                className="edit-btn"
                onClick={() => onEdit(device)}
                aria-label={`Edit ${displayLabel(device)}`}
              >
                Edit
              </button>
            )}
            {onMovePlace && device.place_id && places.length > 1 && (
              <button
                type="button"
                className="move-btn"
                onClick={() => setMovingDeviceId(device.id)}
                aria-label={`Move ${displayLabel(device)}`}
              >
                Move
              </button>
            )}
            {onDecommission && (
              <button
                type="button"
                className="decommission-btn"
                onClick={() => onDecommission(device)}
                aria-label={`${decommissionLabel} ${displayLabel(device)}`}
              >
                {decommissionLabel}
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="delete-btn-small"
                onClick={() => onDelete(device.id)}
                aria-label={`Delete ${displayLabel(device)}`}
              >
                ×
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const handleMove = (device, placeId) => {
    onMovePlace?.(device, placeId);
    setMovingDeviceId(null);
  };

  return (
    <div className="device-list">
      {movingDeviceId && (() => {
        const device = devices.find((d) => d.id === movingDeviceId);
        const movePlaces = device ? places.filter((p) => p.id !== device.place_id) : [];
        return (
          <div className="move-place-modal" role="dialog" aria-label="Move device to place">
            <div className="move-place-content">
              <h4>Move to place</h4>
              <select
                onChange={(e) => {
                  const pid = e.target.value;
                  if (pid && device) {
                    handleMove(device, parseInt(pid, 10));
                  }
                }}
                defaultValue=""
              >
                <option value="">Select place</option>
                {movePlaces.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locations?.find((l) => l.id === p.location_id)?.name || ''} — {p.name}
                  </option>
                ))}
              </select>
              <button type="button" className="cancel-btn" onClick={() => setMovingDeviceId(null)}>Cancel</button>
            </div>
          </div>
        );
      })()}
      <div className="device-cards">
        {devices.map((device) => (
          <DeviceCard key={device.id} device={device} />
        ))}
      </div>
      <div className="device-table-wrapper">
        <table className="device-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>User</th>
            <th>Model</th>
            <th>Serial</th>
            <th>Status</th>
            <th>Place</th>
            <th>Purchase Date</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => (
            <tr key={device.id}>
              <td>{device.type}</td>
              <td>{device.user || '—'}</td>
              <td>{device.model || '—'}</td>
              <td>{device.serial_number || '—'}</td>
              <td>
                <StatusControl device={device} />
              </td>
              <td>{device.place_name ? `${device.location_name || ''} — ${device.place_name}` : (device.location || '—')}</td>
              <td>{formatDate(device.purchase_date)}</td>
              <td>
                <div className="device-actions">
                  {onEdit && (
                    <button
                      type="button"
                      className="edit-btn"
                      onClick={() => onEdit(device)}
                      aria-label={`Edit ${displayLabel(device)}`}
                    >
                      Edit
                    </button>
                  )}
                  {onMovePlace && device.place_id && places.length > 1 && (
                    <button
                      type="button"
                      className="move-btn"
                      onClick={() => setMovingDeviceId(device.id)}
                      aria-label={`Move ${displayLabel(device)}`}
                    >
                      Move
                    </button>
                  )}
                  {onDecommission && (
                    <button
                      type="button"
                      className="decommission-btn"
                      onClick={() => onDecommission(device)}
                      aria-label={`${decommissionLabel} ${displayLabel(device)}`}
                    >
                      {decommissionLabel}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="delete-btn-small"
                      onClick={() => onDelete(device.id)}
                      aria-label={`Delete ${displayLabel(device)}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

export default DeviceList;
