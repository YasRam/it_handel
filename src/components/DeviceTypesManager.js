import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchDeviceTypes, createDeviceType, updateDeviceType, deleteDeviceType } from '../api/deviceTypeApi';
import { useI18n, typeLabel } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

function DeviceTypesManager({ onError, onTypesChange }) {
  const [types, setTypes] = useState([]);
  const [newType, setNewType] = useState('');
  const [editingType, setEditingType] = useState(null);
  const [loading, setLoading] = useState(true);
  const [localError, setLocalError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const { t } = useI18n();
  const columns = useMemo(() => ({ id: (dt) => dt.id, name: (dt) => typeLabel(t, dt.name) }), [t]);
  const view = useTableView(types, columns);

  const loadTypes = useCallback(async () => {
    try {
      setLocalError(null);
      const data = await fetchDeviceTypes();
      setTypes(data);
      onTypesChange?.(data);
    } catch (err) {
      const msg = err.message || t('types.loadFailed');
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setLoading(false);
    }
  }, [onError, onTypesChange, t]);

  useEffect(() => {
    loadTypes();
  }, [loadTypes]);

  const handleAdd = async (e) => {
    e.preventDefault();
    const trimmed = newType.trim().toLowerCase();
    if (!trimmed || adding) return;
    const existing = types.some((dt) => dt.name === trimmed);
    if (existing) {
      setLocalError(t('types.exists', { name: trimmed }));
      return;
    }
    try {
      setAdding(true);
      setLocalError(null);
      await createDeviceType(trimmed);
      setNewType('');
      await loadTypes();
    } catch (err) {
      const msg = err.message || t('types.addFailed');
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setAdding(false);
    }
  };

  const handleEdit = (type) => {
    setEditingType(type);
    setNewType(type.name);
    setLocalError(null);
  };

  const handleCancelEdit = () => {
    setEditingType(null);
    setNewType('');
    setLocalError(null);
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    const trimmed = newType.trim().toLowerCase();
    if (!trimmed || !editingType || saving) return;
    const existing = types.filter((dt) => dt.id !== editingType.id).some((dt) => dt.name === trimmed);
    if (existing) {
      setLocalError(t('types.exists', { name: trimmed }));
      return;
    }
    try {
      setSaving(true);
      setLocalError(null);
      await updateDeviceType(editingType.id, trimmed);
      setEditingType(null);
      setNewType('');
      await loadTypes();
    } catch (err) {
      const msg = err.message || t('types.updateFailed');
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const type = types.find((dt) => dt.id === id);
    if (!type || !window.confirm(t('types.confirmRemove', { name: typeLabel(t, type.name) }))) return;
    try {
      setLocalError(null);
      if (editingType?.id === id) handleCancelEdit();
      await deleteDeviceType(id);
      await loadTypes();
    } catch (err) {
      const msg = err.message || t('types.removeFailed');
      setLocalError(msg);
      onError?.(msg);
    }
  };

  const trimmedInput = newType.trim();
  const isValid = trimmedInput.length > 0;
  const isDuplicate = isValid && (editingType
    ? types.filter((dt) => dt.id !== editingType.id).some((dt) => dt.name === trimmedInput.toLowerCase())
    : types.some((dt) => dt.name === trimmedInput.toLowerCase()));

  if (loading) {
    return (
      <div className="device-types-manager device-types-loading">
        <div className="loading-spinner" />
        <p className="loading-text">{t('types.loading')}</p>
      </div>
    );
  }

  return (
    <div className="device-types-manager">
      <div className="device-types-header">
        <h3>{t('nav.deviceTypes')}</h3>
        <p className="device-types-subtitle">
          {t('types.subtitle')}
        </p>
      </div>

      {localError && (
        <div className="device-types-error" role="alert">
          {localError}
        </div>
      )}

      <form onSubmit={editingType ? handleUpdate : handleAdd} className="device-type-form">
        <input
          type="text"
          value={newType}
          onChange={(e) => setNewType(e.target.value)}
          placeholder={t('types.placeholder')}
          aria-label={editingType ? t('types.edit') : t('types.new')}
          aria-invalid={isDuplicate}
          disabled={adding || saving}
          autoCapitalize="off"
          autoComplete="off"
        />
        <button
          type="submit"
          className="add-btn"
          disabled={!isValid || isDuplicate || adding || saving}
          aria-label={editingType ? t('common.saveChanges') : t('types.add')}
        >
          {editingType ? (saving ? t('common.saving') : t('common.save')) : (adding ? t('common.adding') : t('types.addShort'))}
        </button>
        {editingType && (
          <button
            type="button"
            className="cancel-btn"
            onClick={handleCancelEdit}
            disabled={saving}
            aria-label={t('common.cancelEdit')}
          >
            {t('common.cancel')}
          </button>
        )}
      </form>

      {isDuplicate && (
        <p className="device-type-hint">{t('types.duplicate')}</p>
      )}

      {types.length > 0 && <TableSearch view={view} />}
      <div className="device-types-table-wrapper">
        {types.length === 0 ? (
          <p className="device-types-empty">
            {t('types.empty')}
          </p>
        ) : (
          <table className="device-types-table">
            <thead>
              <tr>
                <SortTh view={view} col="id">{t('types.id')}</SortTh>
                <SortTh view={view} col="name">{t('types.name')}</SortTh>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((dt) => (
                <tr key={dt.id}>
                  <td>{dt.id}</td>
                  <td>
                    <span className="device-type-name">{typeLabel(t, dt.name)}</span>{dt.category && dt.category !== 'other' && <small className="device-type-category"> · {t(`category.${dt.category}`)}</small>}
                  </td>
                  <td>
                    <div className="device-type-actions">
                      <button
                        type="button"
                        className="edit-btn"
                        onClick={() => handleEdit(dt)}
                        aria-label={t('types.editNamed', { name: dt.name })}
                        title={t('types.editTitle')}
                        disabled={!!editingType}
                      >
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        className="delete-btn-small"
                        onClick={() => handleDelete(dt.id)}
                        aria-label={t('types.removeNamed', { name: dt.name })}
                        title={t('types.removeTitle')}
                        disabled={!!editingType}
                      >
                        ×
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default DeviceTypesManager;
