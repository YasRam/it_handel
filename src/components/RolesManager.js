import React, { useState } from 'react';
import { createRole, updateRole, deleteRole } from '../api/userApi';
import { useI18n } from '../i18n';

const BASES = ['provider', 'user', 'viewer'];

/** Name of a role: built-in roles use the translated role name. */
export const roleName = (t, role) => (role?.built_in ? t(`role.${role.name}`) : role?.name || '');

/**
 * Roles: each one is a set of permissions (screen × action). Admins give users a role per location.
 * `roles` and `screens` come from GET /api/roles; `onChange` reloads them.
 */
function RolesManager({ roles, screens, onChange, onError }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(null); // null, 'new' or a role
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const open = (role) => {
    setEditing(role);
    setForm(role === 'new'
      ? { name: '', base: 'user', permissions: [] }
      : { name: role.name, base: role.base, permissions: [...role.permissions] });
  };
  const toggle = (perm) => setForm((f) => ({
    ...f,
    permissions: f.permissions.includes(perm) ? f.permissions.filter((p) => p !== perm) : [...f.permissions, perm],
  }));
  const toggleRow = (screen) => setForm((f) => {
    const perms = screens[screen].map((a) => `${screen}.${a}`);
    const all = perms.every((p) => f.permissions.includes(p));
    return { ...f, permissions: all ? f.permissions.filter((p) => !perms.includes(p)) : [...new Set([...f.permissions, ...perms])] };
  });

  const save = async (e) => {
    e.preventDefault();
    try {
      setBusy(true);
      if (editing === 'new') await createRole(form);
      else await updateRole(editing.id, form);
      setEditing(null);
      await onChange();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (role) => {
    if (!window.confirm(t('roles.confirmDelete', { name: roleName(t, role) }))) return;
    try {
      await deleteRole(role.id);
      await onChange();
    } catch (err) {
      onError?.(err.message);
    }
  };

  const actions = [...new Set(Object.values(screens).flat())];

  return (
    <section className="roles-manager" aria-labelledby="roles-title">
      <h3 id="roles-title">{t('roles.title')}</h3>
      <p className="users-subtitle">{t('roles.subtitle')}</p>

      {editing ? (
        <form className="type-form" onSubmit={save}>
          <div className="form-row">
            <label>{t('roles.name')}
              <input value={editing !== 'new' && editing.built_in ? roleName(t, editing) : form.name} onChange={(e) => { const { value } = e.target; setForm((f) => ({ ...f, name: value })); }} disabled={editing !== 'new' && editing.built_in} maxLength={60} required />
            </label>
            <label>{t('roles.base')}
              <select value={form.base} onChange={(e) => { const { value } = e.target; setForm((f) => ({ ...f, base: value })); }}>
                {BASES.map((b) => <option key={b} value={b}>{t(`roles.base.${b}`)}</option>)}
              </select>
            </label>
          </div>
          <div className="roles-matrix-wrap">
            <table className="device-types-table roles-matrix">
              <thead>
                <tr>
                  <th>{t('roles.screen')}</th>
                  {actions.map((a) => <th key={a}>{t(`roles.action.${a}`)}</th>)}
                  <th>{t('roles.allRow')}</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(screens).map((s) => (
                  <tr key={s}>
                    <td>{t(`roles.screen.${s}`)}</td>
                    {actions.map((a) => (
                      <td key={a}>
                        {screens[s].includes(a) && (
                          <input
                            type="checkbox"
                            checked={form.permissions.includes(`${s}.${a}`)}
                            onChange={() => toggle(`${s}.${a}`)}
                            aria-label={`${t(`roles.screen.${s}`)}: ${t(`roles.action.${a}`)}`}
                          />
                        )}
                      </td>
                    ))}
                    <td>
                      <button type="button" className="edit-btn" onClick={() => toggleRow(s)}>{t('roles.toggleRow')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="users-subtitle">{t('roles.matrixHint')}</p>
          <div className="form-actions">
            <button type="submit" className="add-btn" disabled={busy}>{busy ? t('common.saving') : t('common.save')}</button>
            <button type="button" className="cancel-btn" onClick={() => setEditing(null)} disabled={busy}>{t('common.cancel')}</button>
          </div>
        </form>
      ) : (
        <button type="button" className="add-btn" onClick={() => open('new')}>+ {t('roles.add')}</button>
      )}

      <div className="users-table-wrapper">
        <table className="device-types-table">
          <thead>
            <tr>
              <th>{t('roles.name')}</th>
              <th>{t('roles.base')}</th>
              <th>{t('roles.permissions')}</th>
              <th>{t('roles.users')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id}>
                <td>{roleName(t, r)}{r.built_in && <small className="roles-builtin"> · {t('roles.builtIn')}</small>}</td>
                <td>{t(`roles.base.${r.base}`)}</td>
                <td>{t('roles.permCount', { n: r.permissions.length })}</td>
                <td>{r.user_count}</td>
                <td>
                  <button type="button" className="edit-btn" onClick={() => open(r)}>{t('common.edit')}</button>
                  {!r.built_in && (
                    <button type="button" className="delete-btn-small" onClick={() => remove(r)} aria-label={t('roles.deleteNamed', { name: r.name })}>×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default RolesManager;
