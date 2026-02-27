import React, { useState, useEffect, useCallback } from 'react';
import { fetchActivity } from '../api/activityApi';
import { fetchLocations } from '../api/locationApi';

const ACTION_LABELS = {
  create: 'created',
  update: 'updated',
  delete: 'deleted',
  move: 'moved',
  decommission: 'decommissioned',
};

const ENTITY_LABELS = {
  todo: 'Todo',
  device: 'Device',
  user: 'User',
  place: 'Place',
  location: 'Location',
};

function ActivityLog({ onError, isAdmin }) {
  const [activities, setActivities] = useState([]);
  const [locations, setLocations] = useState([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [durationFilter, setDurationFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const loadActivity = useCallback(async () => {
    try {
      setLoading(true);
      const data = await fetchActivity({
        locationId: locationFilter || null,
        since: durationFilter || null,
        limit: 50,
      });
      setActivities(data);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [locationFilter, durationFilter, onError]);

  const loadLocations = useCallback(async () => {
    try {
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  useEffect(() => {
    loadActivity();
    const t = setInterval(loadActivity, 15000);
    return () => clearInterval(t);
  }, [loadActivity]);

  useEffect(() => {
    if (isAdmin) loadLocations();
  }, [isAdmin, loadLocations]);

  const formatDetails = (activity) => {
    let details = {};
    try {
      details = activity.details ? (typeof activity.details === 'string' ? JSON.parse(activity.details) : activity.details) : {};
    } catch (e) {}
    const parts = [];
    if (activity.action === 'create' && details.text) parts.push(`"${details.text}"`);
    if (activity.action === 'update' && details.status) parts.push(`status → ${details.status}`);
    if (activity.action === 'move') {
      if (details.from_location && details.to_location) parts.push(`${details.from_location} → ${details.to_location} (${details.to_place || ''})`);
      else if (details.to_place) parts.push(`to ${details.to_place}`);
    }
    return parts.length ? parts.join(' ') : null;
  };

  const formatTime = (dateStr) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleString();
    } catch {
      return dateStr;
    }
  };

  if (loading && activities.length === 0) {
    return <p className="empty-message">Loading activity...</p>;
  }

  return (
    <div className="activity-log">
      <div className="activity-header">
        <h3>Activity Log</h3>
        <p className="activity-subtitle">
          Progress and notifications relevant to you.
        </p>
        {isAdmin && (
          <div className="activity-filters">
            {locations.length > 0 && (
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="activity-filter"
              >
                <option value="">All locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            )}
            {isAdmin && (
              <select
                value={durationFilter}
                onChange={(e) => setDurationFilter(e.target.value)}
                className="activity-filter"
                title="Duration filter - admin only"
              >
                <option value="">All time</option>
                <option value="1">Last 1 day</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
              </select>
            )}
          </div>
        )}
      </div>

      <div className="activity-list">
        {activities.length === 0 ? (
          <p className="empty-message">No activity yet.</p>
        ) : (
          <ul>
            {activities.map((a) => (
              <li key={a.id} className="activity-item">
                <span className="activity-time">{formatTime(a.created_at)}</span>
                <span className="activity-content">
                  <strong className={`name-by-role name-role-${a.user_role || 'user'}`}>{a.username || 'Unknown'}</strong>{' '}
                  {ACTION_LABELS[a.action] || a.action}{' '}
                  {ENTITY_LABELS[a.entity_type] || a.entity_type}
                  {a.entity_id && ` #${a.entity_id}`}
                  {a.location_name && ` in ${a.location_name}`}
                  {formatDetails(a) && ` — ${formatDetails(a)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default ActivityLog;
