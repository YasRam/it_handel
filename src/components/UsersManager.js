import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchUsers, createUser, updateUser, deleteUser, fetchRoles } from '../api/userApi';
import { fetchLocations } from '../api/locationApi';
import { useI18n } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';
import RolesManager, { roleName } from './RolesManager';

function UsersManager({ onError }) {
  const [users, setUsers] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '', access: [] });
  const { t } = useI18n();
  const columns = useMemo(() => ({
    username: (u) => u.username,
    name: (u) => u.full_name,
    email: (u) => u.email,
    role: (u) => t(`role.${u.role}`),
    location: (u) => u.location_name,
    teams: (u) => u.teams,
    status: (u) => (u.active === false ? t('users.disabled') : t('users.active')),
    login: (u) => u.last_login_at,
    department: (u) => u.department,
    phone: (u) => u.phone,
  }), [t]);
  const view = useTableView(users, columns);
  const [saving, setSaving] = useState(false);
  const [locationFilter, setLocationFilter] = useState('');
  const [roleData, setRoleData] = useState({ roles: [], screens: {} });
  const roleById = Object.fromEntries(roleData.roles.map((r) => [r.id, r]));
  // Older accounts have one role and one location: show it as one row.
  const accessRows = (user) => {
    if (user.access?.length) return user.access.map((a) => ({ location_id: String(a.location_id), role_id: String(a.role_id) }));
    const builtIn = roleData.roles.find((r) => r.built_in && r.name === user.role);
    return user.location_id && builtIn ? [{ location_id: String(user.location_id), role_id: String(builtIn.id) }] : [];
  };
  const setRow = (i, k, v) => setForm((p) => ({ ...p, access: p.access.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));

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

  const loadRoles = useCallback(async () => {
    try {
      setRoleData(await fetchRoles());
    } catch (err) {
      onError?.(err.message);
    }
  }, [onError]);
  useEffect(() => { loadRoles(); }, [loadRoles]);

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
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '', access: [] });
    setEditingUser(null);
    setShowForm(false);
  };

  const handleCreate = () => {
    setForm({ username: '', password: '', role: 'user', location_id: '', email: '', full_name: '', phone: '', department: '', access: [] });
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
      access: accessRows(user),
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
    if (role !== 'admin') {
      const rows = form.access.filter((r) => r.location_id && r.role_id);
      payload.access = rows.map((r) => ({ location_id: Number(r.location_id), role_id: Number(r.role_id) }));
      payload.location_id = rows.length ? Number(rows[0].location_id) : null;
      // The server keeps the single role in step with the roles given; this is only the starting value.
      payload.role = rows.length ? (roleById[rows[0].role_id]?.base || 'user') : 'user';
    }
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

      <TableSearch view={view} />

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
            <label className="type-field-check">
              <input
                type="checkbox"
                checked={form.role === 'admin'}
                onChange={(e) => { const { checked } = e.target; setForm((p) => ({ ...p, role: checked ? 'admin' : 'user' })); }}
              />
              {t('users.isAdmin')}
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
          {form.role !== 'admin' && (
            <fieldset className="type-fields">
              <legend>{t('users.access')}</legend>
              <p className="users-subtitle">{t('users.accessHint')}</p>
              {form.access.map((row, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <div key={i} className="type-field-row">
                  <label>{t('common.location')}
                    <select value={row.location_id} onChange={(e) => setRow(i, 'location_id', e.target.value)} required>
                      <option value="">{t('common.choose')}</option>
                      {locations.map((l) => (
                        <option key={l.id} value={l.id} disabled={form.access.some((r, j) => j !== i && r.location_id === String(l.id))}>{l.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>{t('users.role')}
                    <select value={row.role_id} onChange={(e) => setRow(i, 'role_id', e.target.value)} required>
                      <option value="">{t('common.choose')}</option>
                      {roleData.roles.map((r) => <option key={r.id} value={r.id}>{roleName(t, r)}</option>)}
                    </select>
                  </label>
                  <button type="button" className="delete-btn-small" onClick={() => setForm((p) => ({ ...p, access: p.access.filter((_, j) => j !== i) }))} aria-label={t('users.removeAccess')}>×</button>
                </div>
              ))}
              <button type="button" className="cancel-btn" onClick={() => setForm((p) => ({ ...p, access: [...p.access, { location_id: '', role_id: '' }] }))}>
                + {t('users.addAccess')}
              </button>
            </fieldset>
          )}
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
              <SortTh view={view} col="username">{t('login.username')}</SortTh>
              <SortTh view={view} col="name">{t('users.fullName')}</SortTh>
              <SortTh view={view} col="email">{t('users.email')}</SortTh>
              <SortTh view={view} col="role">{t('users.role')}</SortTh>
              <SortTh view={view} col="location">{t('common.location')}</SortTh>
              <SortTh view={view} col="teams">{t('users.teams')}</SortTh>
              <SortTh view={view} col="status">{t('users.status')}</SortTh>
              <SortTh view={view} col="login">{t('users.lastLogin')}</SortTh>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((u) => (
              <tr key={u.id} className={u.active === false ? 'user-disabled' : undefined}>
                <td>{u.username}</td>
                <td>{u.full_name || '—'}</td>
                <td>{u.email || '—'}</td>
                <td>
                  {u.role === 'admin' || !accessRows(u).length
                    ? <span className="role-badge-inline">{t(`role.${u.role}`)}</span>
                    : accessRows(u).map((r) => (
                      <span key={r.location_id} className="role-badge-inline user-access-chip">
                        {locations.find((l) => String(l.id) === r.location_id)?.name}: {roleName(t, roleById[r.role_id])}
                      </span>
                    ))}
                </td>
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
      <RolesManager roles={roleData.roles} screens={roleData.screens} onChange={loadRoles} onError={(m) => { setError(m); onError?.(m); }} />
    </div>
  );
}

export default UsersManager;
