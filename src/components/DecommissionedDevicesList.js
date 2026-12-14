import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { fetchDecommissionedDevices } from '../api/deviceApi';
import { fetchLocations } from '../api/locationApi';
import { useI18n, typeLabel } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

function DecommissionedDevicesList({ onError, isAdmin }) {
  const [devices, setDevices] = useState([]);
  const [locations, setLocations] = useState([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const { t, lang } = useI18n();
  const columns = useMemo(() => ({
    type: (d) => typeLabel(t, d.type),
    model: (d) => d.model,
    serial: (d) => d.serial_number,
    user: (d) => d.user,
    location: (d) => d.location_name || d.location,
    condition: (d) => d.technical_condition,
    reason: (d) => d.reason_for_decommissioning,
    details: (d) => d.notes,
    date: (d) => d.decommissioning_date,
  }), [t]);
  const view = useTableView(devices, columns);

  const load = useCallback(async () => {
    try {
      const data = await fetchDecommissionedDevices(locationFilter || null);
      setDevices(Array.isArray(data) ? data : []);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [locationFilter, onError]);

  const loadLocations = useCallback(async () => {
    try {
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isAdmin) loadLocations();
  }, [isAdmin, loadLocations]);

  const formatDate = (d) => {
    if (!d) return '—';
    try {
      return new Date(d).toLocaleDateString(lang === 'ar' ? 'ar-EG' : undefined);
    } catch {
      return d;
    }
  };

  if (loading) return <p className="empty-message">{t('common.loading')}</p>;

  return (
    <div className="decommissioned-list">
      {isAdmin && locations.length > 1 && (
        <div className="decommissioned-filter">
          <label>
            {t('filter.byLocation')}
            <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
              <option value="">{t('filter.allLocations')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {devices.length === 0 ? (
        <p className="empty-message">{t('decom.none')}</p>
      ) : (
    <div className="device-list">
      <TableSearch view={view} />
      <div className="device-types-table-wrapper">
        <table className="device-types-table device-table">
          <thead>
            <tr>
              <SortTh view={view} col="type">{t('devices.type')}</SortTh>
              <SortTh view={view} col="model">{t('devices.model')}</SortTh>
              <SortTh view={view} col="serial">{t('devices.serial')}</SortTh>
              <SortTh view={view} col="user">{t('devices.user')}</SortTh>
              <SortTh view={view} col="location">{t('common.location')}</SortTh>
              <SortTh view={view} col="condition">{t('decom.condition')}</SortTh>
              <SortTh view={view} col="reason">{t('decom.reasonShort')}</SortTh>
              <SortTh view={view} col="details">{t('decom.details')}</SortTh>
              <SortTh view={view} col="date">{t('common.date')}</SortTh>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((d) => (
              <tr key={d.id}>
                <td>{typeLabel(t, d.type)}</td>
                <td>{d.model || '—'}</td>
                <td>{d.serial_number || '—'}</td>
                <td>{d.user || '—'}</td>
                <td>{d.location_name || d.location || '—'}</td>
                <td>{d.technical_condition || '—'}</td>
                <td>{d.reason_for_decommissioning || '—'}</td>
                <td>{d.notes || '—'}</td>
                <td>{formatDate(d.decommissioning_date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
      )}
    </div>
  );
}

export default DecommissionedDevicesList;
