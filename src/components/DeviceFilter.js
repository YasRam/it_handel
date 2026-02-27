import React from 'react';
import { DEVICE_STATUSES } from '../constants';

function DeviceFilter({ typeFilter, locationFilter, placeFilter, statusFilter, deviceTypes, locations, places, onTypeChange, onLocationChange, onPlaceChange, onStatusChange, isAdmin }) {
  const types = deviceTypes || [];
  const locs = locations || [];
  const placeOpts = places || [];

  return (
    <div className="device-filter">
      <label>
        Filter by type
        <select
          value={typeFilter}
          onChange={(e) => onTypeChange(e.target.value)}
          aria-label="Filter by type"
        >
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t.id} value={t.name}>{t.name}</option>
          ))}
        </select>
      </label>
      {isAdmin && locs.length > 0 && (
        <label>
          Filter by location
          <select
            value={locationFilter}
            onChange={(e) => onLocationChange(e.target.value)}
            aria-label="Filter by location"
          >
            <option value="">All locations</option>
            {locs.map((loc) => (
              <option key={loc.id} value={loc.id}>{loc.name}</option>
            ))}
          </select>
        </label>
      )}
      {!isAdmin && placeOpts.length > 0 && (
        <label>
          Filter by place
          <select
            value={placeFilter}
            onChange={(e) => onPlaceChange(e.target.value)}
            aria-label="Filter by place"
          >
            <option value="">All places</option>
            {placeOpts.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Filter by status
        <select
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {DEVICE_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

export default DeviceFilter;
