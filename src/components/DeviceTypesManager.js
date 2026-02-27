import React, { useState, useEffect, useCallback } from 'react';
import { fetchDeviceTypes, createDeviceType, updateDeviceType, deleteDeviceType } from '../api/deviceTypeApi';

function DeviceTypesManager({ onError, onTypesChange }) {
  const [types, setTypes] = useState([]);
  const [newType, setNewType] = useState('');
  const [editingType, setEditingType] = useState(null);
  const [loading, setLoading] = useState(true);
  const [localError, setLocalError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadTypes = useCallback(async () => {
    try {
      setLocalError(null);
      const data = await fetchDeviceTypes();
      setTypes(data);
      onTypesChange?.(data);
    } catch (err) {
      const msg = err.message || 'Failed to load device types';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setLoading(false);
    }
  }, [onError, onTypesChange]);

  useEffect(() => {
    loadTypes();
  }, [loadTypes]);

  const handleAdd = async (e) => {
    e.preventDefault();
    const trimmed = newType.trim().toLowerCase();
    if (!trimmed || adding) return;
    const existing = types.some((t) => t.name === trimmed);
    if (existing) {
      setLocalError(`"${trimmed}" already exists`);
      return;
    }
    try {
      setAdding(true);
      setLocalError(null);
      await createDeviceType(trimmed);
      setNewType('');
      await loadTypes();
    } catch (err) {
      const msg = err.message || 'Failed to add device type';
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
    const existing = types.filter((t) => t.id !== editingType.id).some((t) => t.name === trimmed);
    if (existing) {
      setLocalError(`"${trimmed}" already exists`);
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
      const msg = err.message || 'Failed to update device type';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const type = types.find((t) => t.id === id);
    if (!type || !window.confirm(`Remove "${type.name}"? Devices using this type will need to be updated.`)) return;
    try {
      setLocalError(null);
      if (editingType?.id === id) handleCancelEdit();
      await deleteDeviceType(id);
      await loadTypes();
    } catch (err) {
      const msg = err.message || 'Failed to remove device type';
      setLocalError(msg);
      onError?.(msg);
    }
  };

  const trimmedInput = newType.trim();
  const isValid = trimmedInput.length > 0;
  const isDuplicate = isValid && (editingType
    ? types.filter((t) => t.id !== editingType.id).some((t) => t.name === trimmedInput.toLowerCase())
    : types.some((t) => t.name === trimmedInput.toLowerCase()));

  if (loading) {
    return (
      <div className="device-types-manager device-types-loading">
        <div className="loading-spinner" />
        <p className="loading-text">Loading device types...</p>
      </div>
    );
  }

  return (
    <div className="device-types-manager">
      <div className="device-types-header">
        <h3>Device Types</h3>
        <p className="device-types-subtitle">
          Manage categories for your devices. Add types like laptop, phone, or projector.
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
          placeholder="e.g. laptop, projector, monitor"
          aria-label={editingType ? 'Edit device type' : 'New device type'}
          aria-invalid={isDuplicate}
          disabled={adding || saving}
          autoCapitalize="off"
          autoComplete="off"
        />
        <button
          type="submit"
          className="add-btn"
          disabled={!isValid || isDuplicate || adding || saving}
          aria-label={editingType ? 'Save changes' : 'Add device type'}
        >
          {editingType ? (saving ? 'Saving…' : 'Save') : (adding ? 'Adding…' : 'Add Type')}
        </button>
        {editingType && (
          <button
            type="button"
            className="cancel-btn"
            onClick={handleCancelEdit}
            disabled={saving}
            aria-label="Cancel edit"
          >
            Cancel
          </button>
        )}
      </form>

      {isDuplicate && (
        <p className="device-type-hint">This type already exists.</p>
      )}

      <div className="device-types-table-wrapper">
        {types.length === 0 ? (
          <p className="device-types-empty">
            No device types yet. Add one above to get started.
          </p>
        ) : (
          <table className="device-types-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => (
                <tr key={t.id}>
                  <td>{t.id}</td>
                  <td>
                    <span className="device-type-name">{t.name}</span>
                  </td>
                  <td>
                    <div className="device-type-actions">
                      <button
                        type="button"
                        className="edit-btn"
                        onClick={() => handleEdit(t)}
                        aria-label={`Edit ${t.name}`}
                        title="Edit type"
                        disabled={!!editingType}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="delete-btn-small"
                        onClick={() => handleDelete(t.id)}
                        aria-label={`Remove ${t.name}`}
                        title="Remove type"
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
