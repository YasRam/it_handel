import React, { useMemo, useState } from 'react';
import { useI18n, typeLabel, fieldLabel, isTypeField } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

const DEVICE_STATUSES = ['active', 'inactive', 'maintenance'];
const placeText = (d) => (d.place_name ? `${d.location_name || ''} — ${d.place_name}` : (d.location || ''));

function DeviceList({ devices, onEdit, onDelete, onDecommission, onMovePlace, onStatusChange, isEmptyFilter = false, canDelete = true, decommissionLabel, places = [], locations = [] }) {
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [movingDeviceId, setMovingDeviceId] = useState(null);
  const { t, lang } = useI18n();
  const locale = lang === 'ar' ? 'ar-EG' : undefined;
  const decommissionText = decommissionLabel || t('devices.decommission');
  const columns = useMemo(() => ({
    type: (d) => typeLabel(t, d.type),
    user: (d) => d.user,
    model: (d) => d.model,
    serial: (d) => d.serial_number,
    status: (d) => t(`status.${d.status}`),
    place: placeText,
    purchase: (d) => d.purchase_date,
  }), [t]);
  const view = useTableView(devices, columns);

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
        {isEmptyFilter ? t('devices.noMatch') : t('devices.empty')}
      </p>
    );
  }

  const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleDateString(locale);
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
    const parts = [typeLabel(t, device.type)];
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
          aria-label={t('devices.changeStatus', { name: displayLabel(device) })}
        >
          {DEVICE_STATUSES.map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </select>
      );
    }
    return (
      <span className={`status-badge ${statusClass(device.status)}`}>
        {t(`status.${device.status}`)}
      </span>
    );
  };

  const DeviceCard = ({ device }) => {
    const isExpanded = expandedIds.has(device.id);
    return (
      <div className={`device-card ${isExpanded ? 'device-card-expanded' : ''}`}>
        {/* The status control is a sibling of the toggle: interactive controls must not be nested. */}
        <div className="device-card-header">
          <button
            type="button"
            className="device-card-toggle"
            onClick={() => toggleExpanded(device.id)}
            aria-expanded={isExpanded}
            aria-label={`${typeLabel(t, device.type)} — ${isExpanded ? t('devices.collapse') : t('devices.expand')}`}
          >
            <span className="device-card-type">{typeLabel(t, device.type)}</span>
            <span className="device-card-chevron" aria-hidden>{isExpanded ? '▼' : '▶'}</span>
          </button>
          <div className="device-card-status"><StatusControl device={device} /></div>
        </div>
        <div className="device-card-body">
          <dl className="device-card-details">
            <div><dt>{t('devices.user')}</dt><dd>{device.user || '—'}</dd></div>
            <div><dt>{t('devices.model')}</dt><dd>{device.model || '—'}</dd></div>
            <div><dt>{t('devices.serial')}</dt><dd>{device.serial_number || '—'}</dd></div>
            <div><dt>{t('devices.place')}</dt><dd>{device.place_name ? `${device.location_name || ''} — ${device.place_name}` : (device.location || '—')}</dd></div>
            <div><dt>{t('devices.purchase')}</dt><dd>{formatDate(device.purchase_date)}</dd></div>
            {Object.entries(device.specs || {}).filter(([k]) => isTypeField(k)).map(([k, v]) => (
              <div key={k}><dt>{fieldLabel(t, k)}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <div className="device-actions" onClick={(e) => e.stopPropagation()}>
            {onEdit && (
              <button
                type="button"
                className="edit-btn"
                onClick={() => onEdit(device)}
                aria-label={t('devices.editNamed', { name: displayLabel(device) })}
              >
                {t('common.edit')}
              </button>
            )}
            {onMovePlace && device.place_id && places.length > 1 && (
              <button
                type="button"
                className="move-btn"
                onClick={() => setMovingDeviceId(device.id)}
                aria-label={t('devices.moveNamed', { name: displayLabel(device) })}
              >
                {t('devices.move')}
              </button>
            )}
            {onDecommission && (
              <button
                type="button"
                className="decommission-btn"
                onClick={() => onDecommission(device)}
                aria-label={`${decommissionText} ${displayLabel(device)}`}
              >
                {decommissionText}
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="delete-btn-small"
                onClick={() => onDelete(device.id)}
                aria-label={t('devices.deleteNamed', { name: displayLabel(device) })}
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
          <div className="move-place-modal" role="dialog" aria-label={t('devices.moveDialog')}>
            <div className="move-place-content">
              <h4>{t('devices.moveTo')}</h4>
              <select
                onChange={(e) => {
                  const pid = e.target.value;
                  if (pid && device) {
                    handleMove(device, parseInt(pid, 10));
                  }
                }}
                defaultValue=""
              >
                <option value="">{t('device.selectPlace')}</option>
                {movePlaces.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locations?.find((l) => l.id === p.location_id)?.name || ''} — {p.name}
                  </option>
                ))}
              </select>
              <button type="button" className="cancel-btn" onClick={() => setMovingDeviceId(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        );
      })()}
      <TableSearch view={view} />
      <div className="device-cards">
        {view.rows.map((device) => (
          <DeviceCard key={device.id} device={device} />
        ))}
      </div>
      <div className="device-table-wrapper">
        <table className="device-table">
        <thead>
          <tr>
            <SortTh view={view} col="type">{t('devices.type')}</SortTh>
            <SortTh view={view} col="user">{t('devices.user')}</SortTh>
            <SortTh view={view} col="model">{t('devices.model')}</SortTh>
            <SortTh view={view} col="serial">{t('devices.serial')}</SortTh>
            <SortTh view={view} col="status">{t('devices.status')}</SortTh>
            <SortTh view={view} col="place">{t('devices.place')}</SortTh>
            <SortTh view={view} col="purchase">{t('devices.purchaseDate')}</SortTh>
            <th>{t('common.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((device) => (
            <tr key={device.id}>
              <td>{typeLabel(t, device.type)}</td>
              <td>{device.user || '—'}</td>
              <td>{device.model || '—'}</td>
              <td>{device.serial_number || '—'}</td>
              <td>
                <StatusControl device={device} />
              </td>
              <td>{placeText(device) || '—'}</td>
              <td>{formatDate(device.purchase_date)}</td>
              <td>
                <div className="device-actions">
                  {onEdit && (
                    <button
                      type="button"
                      className="edit-btn"
                      onClick={() => onEdit(device)}
                      aria-label={t('devices.editNamed', { name: displayLabel(device) })}
                    >
                      {t('common.edit')}
                    </button>
                  )}
                  {onMovePlace && device.place_id && places.length > 1 && (
                    <button
                      type="button"
                      className="move-btn"
                      onClick={() => setMovingDeviceId(device.id)}
                      aria-label={t('devices.moveNamed', { name: displayLabel(device) })}
                    >
                      {t('devices.move')}
                    </button>
                  )}
                  {onDecommission && (
                    <button
                      type="button"
                      className="decommission-btn"
                      onClick={() => onDecommission(device)}
                      aria-label={`${decommissionText} ${displayLabel(device)}`}
                    >
                      {decommissionText}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="delete-btn-small"
                      onClick={() => onDelete(device.id)}
                      aria-label={t('devices.deleteNamed', { name: displayLabel(device) })}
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
