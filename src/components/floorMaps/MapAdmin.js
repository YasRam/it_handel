import React, { useEffect, useState } from 'react';
import Modal from './Modal';
import { fetchMapAccess } from '../../api/mapApi';

/**
 * Add a new map (location, place in it, drawing) or edit the name/floor of an existing one.
 * The place can be one without a map yet, or a new one typed here.
 */
const NEW_PLACE = 'new';
export function MapFormModal({ map, places, locations = [], t, onSave, onClose }) {
  const firstLocation = locations[0]?.id || places[0]?.location_id || '';
  const placesIn = (lid) => places.filter((p) => String(p.location_id) === String(lid));
  const [f, setF] = useState(() => ({
    location_id: firstLocation,
    place_id: placesIn(firstLocation)[0]?.id || NEW_PLACE,
    new_place: '',
    name: map?.name || '',
    floor: map?.floor || '',
    file: null,
  }));
  const set = (k) => (e) => { const v = k === 'file' ? e.target.files[0] : e.target.value; setF((p) => ({ ...p, [k]: v })); };
  const setLocation = (e) => {
    const lid = e.target.value;
    setF((p) => ({ ...p, location_id: lid, place_id: placesIn(lid)[0]?.id || NEW_PLACE }));
  };
  const freePlaces = placesIn(f.location_id);
  const isNew = f.place_id === NEW_PLACE;
  const submit = (e) => {
    e.preventDefault();
    if (map) return onSave(f);
    if (!f.file || !f.location_id || (isNew ? !f.new_place.trim() : !f.place_id)) return undefined;
    return onSave({ ...f, location_id: Number(f.location_id), new_place: isNew ? f.new_place.trim() : '' });
  };
  return (
    <Modal
      title={map ? t('maps.editMap') : t('maps.addMap')}
      onClose={onClose}
      footer={(
        <>
          <button type="submit" form="fm-map-form" className="add-btn">{map ? t('common.save') : t('common.add')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <form id="fm-map-form" className="fm-form" onSubmit={submit}>
        {!map && (
          locations.length ? (
            <>
              <label>{t('common.location')}
                <select value={f.location_id} onChange={setLocation} required>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label>{t('maps.place')}
                <select value={f.place_id} onChange={set('place_id')} required>
                  {freePlaces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  <option value={NEW_PLACE}>{t('maps.newPlace')}</option>
                </select>
              </label>
              {isNew && (
                <label className="fm-wide">{t('maps.newPlaceName')}
                  <input value={f.new_place} onChange={set('new_place')} maxLength={100} required placeholder={t('maps.newPlaceHint')} />
                </label>
              )}
            </>
          ) : <p className="fm-wide fm-muted">{t('maps.noLocations')}</p>
        )}
        <label>{t('maps.mapName')}<input value={f.name} onChange={set('name')} placeholder={t('maps.mapNameHint')} maxLength={100} /></label>
        <label>{t('maps.floor')}<input value={f.floor} onChange={set('floor')} maxLength={50} /></label>
        {!map && (
          <label className="fm-wide">{t('maps.image')}
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={set('file')} required />
            <small className="fm-muted">{t('maps.imageHint')}</small>
          </label>
        )}
      </form>
    </Modal>
  );
}

/** Admin only: per-user access to one map. "Default" follows the user's role and location. */
export function AccessModal({ map, t, onSave, onClose, onError }) {
  const [users, setUsers] = useState(null);
  const [changes, setChanges] = useState({});
  useEffect(() => {
    fetchMapAccess(map.id).then(setUsers).catch((e) => { onError(e.message); onClose(); });
  }, [map.id, onError, onClose]);
  const value = (u) => (u.id in changes ? changes[u.id] : (u.granted || ''));
  return (
    <Modal
      title={t('maps.access')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="add-btn" disabled={!users} onClick={() => onSave(Object.entries(changes).map(([id, v]) => ({ user_id: Number(id), permission: v || null })))}>{t('common.save')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <p className="fm-muted">{t('maps.accessHint')}</p>
      {!users ? <p>{t('common.loading')}</p> : (
        <table className="fm-access">
          <thead><tr><th>{t('maps.user')}</th><th>{t('maps.role')}</th><th>{t('maps.permission')}</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td>
                <td>{t(`role.${u.role}`)}</td>
                <td>
                  {u.role === 'admin' ? <span className="fm-muted">{t('maps.allAccess')}</span> : (
                    <select value={value(u)} onChange={(e) => { const { value: v } = e.target; setChanges((c) => ({ ...c, [u.id]: v })); }} aria-label={`${t('maps.permission')} ${u.username}`}>
                      <option value="">{t('maps.permDefault', { p: t(`perm.${u.effective}`) })}</option>
                      <option value="none">{t('perm.none')}</option>
                      <option value="view">{t('perm.view')}</option>
                      <option value="edit">{t('perm.edit')}</option>
                    </select>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

export function MoveToMapModal({ count, maps, t, onSave, onClose }) {
  const [target, setTarget] = useState(maps[0]?.id || '');
  return (
    <Modal
      title={t('maps.moveToMap')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="add-btn" disabled={!target} onClick={() => onSave(Number(target))}>{t('common.continue')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <p>{t('maps.moveToMapHint', { n: count })}</p>
      {maps.length ? (
        <label className="fm-form">{t('maps.targetMap')}
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      ) : <p className="fm-muted">{t('maps.noOtherMaps')}</p>}
    </Modal>
  );
}

export function ConfirmModal({ title, message, confirmLabel, t, onConfirm, onClose, danger = true }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className={danger ? 'add-btn fm-btn-danger' : 'add-btn'} onClick={onConfirm}>{confirmLabel}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <p>{message}</p>
    </Modal>
  );
}

/** Text for a room name (or any note) drawn on the map. */
export function LabelModal({ shape, t, onSave, onClose }) {
  const [text, setText] = useState(shape.label || '');
  const [size, setSize] = useState(shape.size || 1);
  return (
    <Modal
      title={shape.id ? t('maps.editText') : t('maps.addText')}
      onClose={onClose}
      footer={(
        <>
          <button type="submit" form="fm-label-form" className="add-btn">{t('common.save')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <form id="fm-label-form" className="fm-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSave(text.trim(), Number(size)); }}>
        <label className="fm-wide">{t('maps.textLabel')}
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} required autoFocus placeholder={t('maps.textHint')} />
        </label>
        <label className="fm-wide">{t('maps.textSize')}
          <input type="range" min="0.5" max="3" step="0.25" value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}
