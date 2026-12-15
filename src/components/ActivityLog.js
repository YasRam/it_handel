import React, { useState, useEffect, useCallback } from 'react';
import { fetchActivity, undoActivity } from '../api/activityApi';
import { fetchLocations } from '../api/locationApi';
import { useI18n } from '../i18n';

// Actions and entity types are translated with the activity.action.* and activity.entity.* keys.

function ActivityLog({ onError, isAdmin }) {
  const { t, lang } = useI18n();
  const label = (prefix, value) => {
    const key = `${prefix}.${value}`;
    const s = t(key);
    return s === key ? value : s;
  };
  const [activities, setActivities] = useState([]);
  const [locations, setLocations] = useState([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [durationFilter, setDurationFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const undo = async (a, force = false) => {
    if (!force && !window.confirm(t('activity.confirmUndo'))) return;
    try {
      await undoActivity(a.id, force);
      await loadActivity();
    } catch (err) {
      if (err.conflicts && !force) {
        if (window.confirm(t('activity.undoConflicts', { n: err.conflicts }))) await undo(a, true);
        return;
      }
      onError?.(err.message);
    }
  };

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
    if (activity.action === 'update' && details.status) parts.push(`${t('activity.status')} → ${t(`status.${details.status}`) === `status.${details.status}` ? details.status : t(`status.${details.status}`)}`);
    if (activity.action === 'move') {
      if (details.from_location && details.to_location) parts.push(`${details.from_location} → ${details.to_location} (${details.to_place || ''})`);
      else if (details.to_place) parts.push(t('activity.toPlace', { name: details.to_place }));
    }
    return parts.length ? parts.join(' ') : null;
  };

  const formatTime = (dateStr) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleString(lang === 'ar' ? 'ar-EG' : undefined);
    } catch {
      return dateStr;
    }
  };

  if (loading && activities.length === 0) {
    return <p className="empty-message">{t('activity.loading')}</p>;
  }

  return (
    <div className="activity-log">
      <div className="activity-header">
        <h3>{t('activity.title')}</h3>
        <p className="activity-subtitle">
          {t('activity.subtitle')}
        </p>
        {isAdmin && (
          <div className="activity-filters">
            {locations.length > 0 && (
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="activity-filter"
                aria-label={t('filter.byLocation')}
              >
                <option value="">{t('filter.allLocations')}</option>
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
                title={t('activity.durationTitle')}
                aria-label={t('activity.durationTitle')}
              >
                <option value="">{t('activity.allTime')}</option>
                <option value="1">{t('activity.last1')}</option>
                <option value="7">{t('activity.last7')}</option>
                <option value="30">{t('activity.last30')}</option>
              </select>
            )}
          </div>
        )}
      </div>

      <div className="activity-list">
        {activities.length === 0 ? (
          <p className="empty-message">{t('activity.empty')}</p>
        ) : (
          <ul>
            {activities.map((a) => (
              <li key={a.id} className="activity-item">
                <span className="activity-time">{formatTime(a.created_at)}</span>
                <span className="activity-content">
                  <strong className={`name-by-role name-role-${a.user_role || 'user'}`}>{a.username || t('activity.unknown')}</strong>{' '}
                  {label('activity.action', a.action)}{' '}
                  {label('activity.entity', a.entity_type)}
                  {a.entity_id && ` #${a.entity_id}`}
                  {a.location_name && ` ${t('activity.in', { name: a.location_name })}`}
                  {formatDetails(a) && ` — ${formatDetails(a)}`}
                  {a.undone_at && <em className="activity-undone"> · {t('activity.undoneBy', { name: a.undone_by_name || '' })}</em>}
                </span>
                {isAdmin && a.can_undo && (
                  <button type="button" className="cancel-btn activity-undo" onClick={() => undo(a)}>{t('activity.undo')}</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default ActivityLog;
