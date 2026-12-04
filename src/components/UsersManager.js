import React, { useState, useEffect, useCallback } from 'react';
import { fetchUsers, createUser, updateUser, deleteUser } from '../api/userApi';
import { fetchLocations } from '../api/locationApi';

function UsersManager({ onError }) {
  const [users, setUsers] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({ username: '', password: '', role: 'user', location_id: '' });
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
    setForm({ username: '', password: '', role: 'user', location_id: '' });
    setEditingUser(null);
    setShowForm(false);
  };

  const handleCreate = () => {
    setForm({ username: '', password: '', role: 'user', location_id: '' });
    setEditingUser(null);
    setShowForm(true);
  };

  const handleEdit = (user) => {
    setForm({
      username: user.username,
      password: '',
      role: (user.role && String(user.role).toLowerCase()) || 'user',
      location_id: user.location_id ? String(user.location_id) : '',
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
    };
    if (form.password && String(form.password).trim()) payload.password = String(form.password).trim();

    try {
      setSaving(true);
      setError(null);
      if (editingUser) {
        await updateUser(editingUser.id, payload);
      } else {
        if (!form.password.trim()) {
          setError('Password is required for new user');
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
    if (!window.confirm('Delete this user?')) return;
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
    return <p className="empty-message">Loading users...</p>;
  }

  return (
    <div className="users-manager">
      <div className="users-header">
        <h3>Users</h3>
        <p className="users-subtitle">Manage user accounts. Role is view-only for non-admins.</p>
        {!showForm && (
          <button type="button" className="add-btn" onClick={handleCreate}>
            + Add User
          </button>
        )}
      </div>

      {locations.length > 1 && (
        <div className="users-filter">
          <label>
            Filter by location
            <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
              <option value="">All locations</option>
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
              Username <span className="required">*</span>
              <input
                type="text"
                value={form.username}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, username: value })); }}
                placeholder="username"
                required
              />
            </label>
            {!editingUser && (
              <label>
                Password <span className="required">*</span>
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
                New password (leave blank to keep)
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
              Role
              <select
                value={form.role || 'user'}
                onChange={(e) => setForm((p) => ({ ...p, role: e.target.value || 'user' }))}
              >
                <option value="user">user</option>
                <option value="admin">admin</option>
                <option value="provider">provider</option>
                <option value="viewer">viewer</option>
              </select>
            </label>
            <label>
              Location
              <select
                value={form.location_id}
                onChange={(e) => { const { value } = e.target; setForm((p) => ({ ...p, location_id: value })); }}
              >
                <option value="">None</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button type="submit" className="add-btn" disabled={saving}>
              {editingUser ? 'Save' : 'Add User'}
            </button>
            <button type="button" className="cancel-btn" onClick={resetForm} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="users-table-wrapper">
        <table className="device-types-table">
          <thead>
            <tr>
              <th>Username</th>
              <th>Role</th>
              <th>Location</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td>
                <td><span className="role-badge-inline">{u.role}</span></td>
                <td>{u.location_name || '—'}</td>
                <td>
                  <button type="button" className="edit-btn" onClick={() => handleEdit(u)}>
                    Edit
                  </button>
                  <button type="button" className="delete-btn-small" onClick={() => handleDelete(u.id)}>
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
