import React from 'react';
import { DEVICE_STATUSES } from '../constants';
import { useI18n, typeLabel } from '../i18n';

function DeviceFilter({ typeFilter, locationFilter, placeFilter, statusFilter, deviceTypes, locations, places, onTypeChange, onLocationChange, onPlaceChange, onStatusChange, isAdmin }) {
  const types = deviceTypes || [];
  const locs = locations || [];
  const placeOpts = places || [];
  const { t } = useI18n();

  return (
    <div className="device-filter">
      <label>
        {t('filter.byType')}
        <select
          value={typeFilter}
          onChange={(e) => onTypeChange(e.target.value)}
          aria-label={t('filter.byType')}
        >
          <option value="">{t('filter.allTypes')}</option>
          {types.map((dt) => (
            <option key={dt.id} value={dt.name}>{typeLabel(t, dt.name)}</option>
          ))}
        </select>
      </label>
      {isAdmin && locs.length > 0 && (
        <label>
          {t('filter.byLocation')}
          <select
            value={locationFilter}
            onChange={(e) => onLocationChange(e.target.value)}
            aria-label={t('filter.byLocation')}
          >
            <option value="">{t('filter.allLocations')}</option>
            {locs.map((loc) => (
              <option key={loc.id} value={loc.id}>{loc.name}</option>
            ))}
          </select>
        </label>
      )}
      {!isAdmin && placeOpts.length > 0 && (
        <label>
          {t('filter.byPlace')}
          <select
            value={placeFilter}
            onChange={(e) => onPlaceChange(e.target.value)}
            aria-label={t('filter.byPlace')}
          >
            <option value="">{t('filter.allPlaces')}</option>
            {placeOpts.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t('filter.byStatus')}
        <select
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          aria-label={t('filter.byStatus')}
        >
          <option value="">{t('filter.allStatuses')}</option>
          {DEVICE_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>{t(`status.${s.value}`)}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

export default DeviceFilter;
