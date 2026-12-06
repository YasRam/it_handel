import React, { useState, useEffect, useCallback } from 'react';
import { fetchUsers, createUser, updateUser, deleteUser } from '../api/userApi';
import { fetchLocations } from '../api/locationApi';
import { useI18n } from '../i18n';

function UsersManager({ onError }) {
  const [users, setUsers] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({ username: '', password: '', role: 'user', location_id: '', email: '' });
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const [locationFilter, setLocationFilter] = useState('');

  const loadUsers = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchUsers(locationFilter || null);
      setUsers(data);
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setLoading(false);
    }
  }, [onError, locationFilter]);

  const loadLocations = useCallback(async () => {
    try {
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);

  const resetForm = () => {
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '' });
    setEditingUser(null);
    setShowForm(false);
  };

  const handleCreate = () => {
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '' });
    setEditingUser(null);
    setShowForm(true);
  };

  const handleEdit = (user) => {
    setForm({
      username: user.username,
      password: '',
      role: (user.role && String(user.role).toLowerCase()) || 'user',
      location_id: user.location_id ? String(user.location_id) : '',
      email: user.email || '',
    });
    setEditingUser(user);
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const role = String(form.role || 'user').trim();
    const payload = {
      username: String(form.username || '').trim(),
      role: role || 'user',
      location_id: form.location_id ? parseInt(form.location_id, 10) : null,
      email: String(form.email || '').trim(),
    };
    if (form.password && String(form.password).trim()) payload.password = String(form.password).trim();

    try {
      setSaving(true);
      setError(null);
      if (editingUser) {
        await updateUser(editingUser.id, payload);
      } else {
        if (!form.password.trim()) {
          setError(t('users.passwordRequired'));
          setSaving(false);
          return;
        }
        await createUser({ ...payload, password: form.password.trim() });
      }
      resetForm();
      await loadUsers();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm(t('users.confirmDelete'))) return;
    try {
      setError(null);
      await deleteUser(id);
      if (editingUser?.id === id) resetForm();
      await loadUsers();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    }
  };

  if (loading) {
    return <p className="empty-message">{t('users.loading')}</p>;
  }

  return (
    <div className="users-manager">
      <div className="users-header">
        <h3>{t('nav.users')}</h3>
        <p className="users-subtitle">{t('users.subtitle')}</p>
        {!showForm && (
          <button type="button" className="add-btn" onClick={handleCreate}>
            + {t('users.add')}
          </button>
        )}
      </div>

      {locations.length > 1 && (
        <div className="users-filter">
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

      {error && (
        <div className="device-types-error" role="alert">
          {error}
        </div>
      )}

      {showForm && (
        <form key={editingUser?.id ?? 'new'} onSubmit={handleSubmit} className="user-form device-form">
          <div className="form-row">
            <label>
              {t('login.username')} <span className="required">*</span>
              <input
                type="text"
                value={form.username}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, username: value })); }}
                placeholder={t('users.usernameHint')}
                required
              />
            </label>
            {!editingUser && (
              <label>
                {t('login.password')} <span className="required">*</span>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, password: value })); }}
                  placeholder="••••••••"
                />
              </label>
            )}
            {editingUser && (
              <label>
                {t('users.newPassword')}
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, password: value })); }}
                  placeholder="••••••••"
                />
              </label>
            )}
          </div>
          <div className="form-row">
            <label>
              {t('users.role')}
              <select
                value={form.role || 'user'}
                onChange={(e) => setForm((p) => ({ ...p, role: e.target.value || 'user' }))}
              >
                <option value="user">{t('role.user')}</option>
                <option value="admin">{t('role.admin')}</option>
                <option value="provider">{t('role.provider')}</option>
                <option value="viewer">{t('role.viewer')}</option>
              </select>
            </label>
            <label>
              {t('common.location')}
              <select
                value={form.location_id}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, location_id: value })); }}
              >
                <option value="">{t('common.none')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </label>
            <label>
              {t('users.email')}
              <input
                type="email"
                value={form.email}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, email: value })); }}
                placeholder={t('users.emailHint')}
                autoComplete="off"
              />
            </label>
          </div>
          <div className="form-actions">
            <button type="submit" className="add-btn" disabled={saving}>
              {editingUser ? t('common.save') : t('users.add')}
            </button>
            <button type="button" className="cancel-btn" onClick={resetForm} disabled={saving}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      <div className="users-table-wrapper">
        <table className="device-types-table">
          <thead>
            <tr>
              <th>{t('login.username')}</th>
              <th>{t('users.role')}</th>
              <th>{t('common.location')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td>
                <td><span className="role-badge-inline">{t(`role.${u.role}`)}</span></td>
                <td>{u.location_name || '—'}</td>
                <td>
                  <button type="button" className="edit-btn" onClick={() => handleEdit(u)} aria-label={t('users.editNamed', { name: u.username })}>
                    {t('common.edit')}
                  </button>
                  <button type="button" className="delete-btn-small" onClick={() => handleDelete(u.id)} aria-label={t('users.deleteNamed', { name: u.username })}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default UsersManager;
