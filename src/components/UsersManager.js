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
  const [form, setForm] = useState({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '' });
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const [locationFilter, setLocationFilter] = useState('');
  const [search, setSearch] = useState('');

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
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '' });
    setEditingUser(null);
    setShowForm(false);
  };

  const handleCreate = () => {
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '' });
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
      full_name: user.full_name || '',
      phone: user.phone || '',
      department: user.department || '',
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
      full_name: String(form.full_name || '').trim(),
      phone: String(form.phone || '').trim(),
      department: String(form.department || '').trim(),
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

  /** Enable/disable or unlock an account from the table. */
  const handleQuickUpdate = async (id, data) => {
    try {
      setError(null);
      await updateUser(id, data);
      await loadUsers();
    } catch (err) {
      setError(err.message);
      onError?.(err.message);
    }
  };

  const q = search.trim().toLowerCase();
  const shownUsers = q
    ? users.filter((u) => [u.username, u.full_name, u.email, u.department, u.phone]
      .some((v) => v && String(v).toLowerCase().includes(q)))
    : users;

  const formatLogin = (value) => (value ? new Date(value).toLocaleString() : t('users.never'));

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

      <div className="users-filter">
        <label>
          {t('users.search')}
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('users.searchHint')} />
        </label>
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
          <div className="form-row">
            <label>
              {t('users.fullName')}
              <input
                type="text"
                value={form.full_name}
                maxLength={100}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, full_name: value })); }}
              />
            </label>
            <label>
              {t('users.phone')}
              <input
                type="tel"
                value={form.phone}
                maxLength={30}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, phone: value })); }}
              />
            </label>
            <label>
              {t('users.department')}
              <input
                type="text"
                value={form.department}
                maxLength={100}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, department: value })); }}
              />
            </label>
          </div>
          <p className="users-subtitle">{t('users.mustChangeHint')}</p>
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
              <th>{t('users.fullName')}</th>
              <th>{t('users.email')}</th>
              <th>{t('users.role')}</th>
              <th>{t('common.location')}</th>
              <th>{t('users.teams')}</th>
              <th>{t('users.status')}</th>
              <th>{t('users.lastLogin')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {shownUsers.map((u) => (
              <tr key={u.id} className={u.active === false ? 'user-disabled' : undefined}>
                <td>{u.username}</td>
                <td>{u.full_name || '—'}</td>
                <td>{u.email || '—'}</td>
                <td><span className="role-badge-inline">{t(`role.${u.role}`)}</span></td>
                <td>{u.location_name || '—'}</td>
                <td>{u.teams || '—'}</td>
                <td>
                  {u.active === false ? t('users.disabled') : t('users.active')}
                  {u.locked && <> · {t('users.locked')}</>}
                  {u.must_change_password && <> · {t('users.mustChange')}</>}
                </td>
                <td>{formatLogin(u.last_login_at)}</td>
                <td>
                  {u.locked && (
                    <button type="button" className="edit-btn" onClick={() => handleQuickUpdate(u.id, { unlock: true })}>
                      {t('users.unlock')}
                    </button>
                  )}
                  <button type="button" className="edit-btn" onClick={() => handleQuickUpdate(u.id, { active: u.active === false })}>
                    {u.active === false ? t('users.enable') : t('users.disable')}
                  </button>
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
