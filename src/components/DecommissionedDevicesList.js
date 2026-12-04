import React, { useState, useEffect, useCallback } from 'react';
import { fetchDecommissionedDevices } from '../api/deviceApi';
import { fetchLocations } from '../api/locationApi';
import { useI18n, typeLabel } from '../i18n';

function DecommissionedDevicesList({ onError, isAdmin }) {
  const [devices, setDevices] = useState([]);
  const [locations, setLocations] = useState([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const { t, lang } = useI18n();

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
      <div className="device-types-table-wrapper">
        <table className="device-types-table device-table">
          <thead>
            <tr>
              <th>{t('devices.type')}</th>
              <th>{t('devices.model')}</th>
              <th>{t('devices.serial')}</th>
              <th>{t('devices.user')}</th>
              <th>{t('common.location')}</th>
              <th>{t('decom.condition')}</th>
              <th>{t('decom.reasonShort')}</th>
              <th>{t('decom.details')}</th>
              <th>{t('common.date')}</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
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
