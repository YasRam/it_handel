import React, { useEffect, useState } from 'react';
import Modal from './Modal';
import { fetchMapAccess } from '../../api/mapApi';

/** Add a new map (place + drawing) or edit the name/floor of an existing one. */
export function MapFormModal({ map, places, t, onSave, onClose }) {
  const [f, setF] = useState({ place_id: places[0]?.id || '', name: map?.name || '', floor: map?.floor || '', file: null });
  const set = (k) => (e) => { const v = k === 'file' ? e.target.files[0] : e.target.value; setF((p) => ({ ...p, [k]: v })); };
  const submit = (e) => {
    e.preventDefault();
    if (!map && (!f.place_id || !f.file)) return;
    onSave(f);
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
          <label className="fm-wide">{t('maps.place')}
            {places.length ? (
              <select value={f.place_id} onChange={set('place_id')} required>
                {places.map((p) => <option key={p.id} value={p.id}>{p.location_name ? `${p.location_name} — ` : ''}{p.name}</option>)}
              </select>
            ) : <span className="fm-muted">{t('maps.noFreePlaces')}</span>}
          </label>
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
