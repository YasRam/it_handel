import React, { useCallback, useEffect, useState } from 'react';
import { useI18n, typeLabel } from '../../i18n';
import { useAuth } from '../../context/AuthContext';
import Modal from '../floorMaps/Modal';
import {
  listTeams, saveTeam, deleteTeam, getSla, saveSla, listCanned, saveCanned, deleteCanned,
  listRecurring, saveRecurring, deleteRecurring, listTicketDevices,
} from '../../api/ticketApi';
import { CATEGORIES, PRIORITIES, formatDateTime, deviceName } from './ticketUtils';

/** Helpdesk settings: teams (routing), SLA targets, canned replies, recurring maintenance. */
function HelpdeskSettings({ onError, locations, meta, onSaved }) {
  const { t, lang } = useI18n();
  const { isAdmin } = useAuth();
  const [teams, setTeams] = useState([]);
  const [sla, setSla] = useState([]);
  const [canned, setCanned] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [devices, setDevices] = useState([]);
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    try {
      const [a, b, c, d] = await Promise.all([listTeams(), getSla(), listCanned(), listRecurring()]);
      setTeams(a); setSla(b); setCanned(c); setRecurring(d);
    } catch (err) {
      onError(err);
    }
  }, [onError]);
  useEffect(() => { load(); listTicketDevices().then(setDevices).catch(() => {}); }, [load]);

  const save = async (fn) => {
    try {
      await fn();
      setEdit(null);
      await load();
      onSaved?.();
    } catch (err) {
      onError(err);
    }
  };
  const remove = (fn) => save(fn);
  const staff = meta?.staff || [];
  const toHours = (m) => Math.round((m / 60) * 100) / 100;

  return (
    <div className="tk-settings">
      <section className="tk-card">
        <div className="tk-card-head">
          <h3>{t('hs.teams')}</h3>
          {isAdmin && <button type="button" className="add-btn" onClick={() => setEdit({ kind: 'team', name: '', location_id: '', member_ids: [] })}>{t('hs.addTeam')}</button>}
        </div>
        <p className="tk-sub">{t('hs.teamsHelp')}</p>
        {teams.length === 0 && <p className="tk-muted">{t('hs.noTeams')}</p>}
        <ul className="tk-mini">
          {teams.map((tm) => (
            <li key={tm.id}>
              <strong>{tm.name}</strong>
              <span className="tk-muted">{tm.location_name || t('hs.allLocations')}</span>
              <span>{tm.members.map((m) => m.username).join('، ') || t('hs.noMembers')}</span>
              {isAdmin && (
                <span className="tk-actions">
                  <button type="button" className="tk-link" onClick={() => setEdit({ kind: 'team', ...tm, location_id: tm.location_id || '', member_ids: tm.members.map((m) => m.id) })}>{t('common.edit')}</button>
                  <button type="button" className="tk-link is-danger" onClick={() => remove(() => deleteTeam(tm.id))}>{t('common.delete')}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="tk-card">
        <h3>{t('hs.sla')}</h3>
        <p className="tk-sub">{t('hs.slaHelp')}</p>
        <table className="tk-table">
          <thead><tr><th>{t('tk.field.priority')}</th><th>{t('hs.responseHours')}</th><th>{t('hs.resolveHours')}</th></tr></thead>
          <tbody>
            {sla.map((row, i) => (
              <tr key={row.priority}>
                <td>{t(`tk.priority.${row.priority}`)}</td>
                {['response_minutes', 'resolve_minutes'].map((col) => (
                  <td key={col}>
                    {isAdmin ? (
                      <input
                        type="number"
                        min="0.25"
                        step="0.25"
                        value={toHours(row[col])}
                        aria-label={`${t(`tk.priority.${row.priority}`)} ${t(col === 'response_minutes' ? 'hs.responseHours' : 'hs.resolveHours')}`}
                        onChange={(e) => {
                          const v = Math.round(Number(e.target.value) * 60);
                          setSla((s) => s.map((x, j) => (j === i ? { ...x, [col]: v } : x)));
                        }}
                      />
                    ) : toHours(row[col])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {isAdmin && <button type="button" className="add-btn" onClick={() => save(() => saveSla(sla))}>{t('hs.saveSla')}</button>}
      </section>

      <section className="tk-card">
        <div className="tk-card-head">
          <h3>{t('hs.canned')}</h3>
          <button type="button" className="add-btn" onClick={() => setEdit({ kind: 'canned', title: '', body: '' })}>{t('hs.addCanned')}</button>
        </div>
        <p className="tk-sub">{t('hs.cannedHelp')}</p>
        <ul className="tk-mini">
          {canned.map((c) => (
            <li key={c.id}>
              <strong>{c.title}</strong>
              <span className="tk-excerpt">{c.body}</span>
              <span className="tk-actions">
                <button type="button" className="tk-link" onClick={() => setEdit({ kind: 'canned', ...c })}>{t('common.edit')}</button>
                <button type="button" className="tk-link is-danger" onClick={() => remove(() => deleteCanned(c.id))}>{t('common.delete')}</button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="tk-card">
        <div className="tk-card-head">
          <h3>{t('hs.recurring')}</h3>
          <button
            type="button"
            className="add-btn"
            onClick={() => setEdit({
              kind: 'recurring', title: '', description: '', category: 'maintenance', priority: 'medium', location_id: locations[0]?.id || '',
              device_id: '', team_id: '', assignee_id: '', interval_days: 30, next_run_at: new Date().toISOString().slice(0, 10), active: true,
            })}
          >{t('hs.addRecurring')}</button>
        </div>
        <p className="tk-sub">{t('hs.recurringHelp')}</p>
        <ul className="tk-mini">
          {recurring.map((r) => (
            <li key={r.id} className={r.active ? '' : 'is-off'}>
              <strong>{r.title}</strong>
              <span>{t('hs.every', { n: r.interval_days })}</span>
              <span className="tk-muted">{r.location_name}{r.device_id ? ` · ${deviceName(r, (n) => typeLabel(t, n))}` : ''}</span>
              <span className="tk-muted">{r.active ? t('hs.next', { date: formatDateTime(r.next_run_at, lang) }) : t('hs.paused')}</span>
              <span className="tk-actions">
                <button type="button" className="tk-link" onClick={() => setEdit({ kind: 'recurring', ...r, next_run_at: String(r.next_run_at).slice(0, 10), device_id: r.device_id || '', team_id: r.team_id || '', assignee_id: r.assignee_id || '' })}>{t('common.edit')}</button>
                <button type="button" className="tk-link is-danger" onClick={() => remove(() => deleteRecurring(r.id))}>{t('common.delete')}</button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {edit && (
        <Modal
          title={t(`hs.edit.${edit.kind}`)}
          wide
          onClose={() => setEdit(null)}
          footer={(
            <>
              <button type="submit" form="hs-form" className="add-btn">{t('common.save')}</button>
              <button type="button" className="cancel-btn" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
            </>
          )}
        >
          <form
            id="hs-form"
            className="tk-form"
            onSubmit={(e) => {
              e.preventDefault();
              const { kind, ...body } = edit;
              if (kind === 'team') save(() => saveTeam({ ...body, location_id: body.location_id || null }));
              if (kind === 'canned') save(() => saveCanned(body));
              if (kind === 'recurring') {
                save(() => saveRecurring({
                  ...body,
                  interval_days: Number(body.interval_days),
                  device_id: body.device_id || null,
                  team_id: body.team_id || null,
                  assignee_id: body.assignee_id || null,
                  next_run_at: new Date(`${body.next_run_at}T08:00:00`).toISOString(),
                }));
              }
            }}
          >
            {edit.kind === 'team' && (
              <>
                <label>{t('hs.teamName')}<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required maxLength={100} /></label>
                <label>{t('tk.field.location_id')}
                  <select value={edit.location_id} onChange={(e) => setEdit({ ...edit, location_id: e.target.value })}>
                    <option value="">{t('hs.allLocations')}</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
                <fieldset className="tk-wide tk-checks">
                  <legend>{t('hs.members')}</legend>
                  {staff.map((u) => (
                    <label key={u.id} className="tk-check">
                      <input
                        type="checkbox"
                        checked={edit.member_ids.includes(u.id)}
                        onChange={(e) => setEdit({ ...edit, member_ids: e.target.checked ? [...edit.member_ids, u.id] : edit.member_ids.filter((x) => x !== u.id) })}
                      />
                      {u.username}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            {edit.kind === 'canned' && (
              <>
                <label className="tk-wide">{t('tk.field.title')}<input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required maxLength={120} /></label>
                <label className="tk-wide">{t('hs.cannedText')}<textarea rows={6} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} required /></label>
              </>
            )}
            {edit.kind === 'recurring' && (
              <>
                <label className="tk-wide">{t('tk.field.title')}<input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required maxLength={200} /></label>
                <label className="tk-wide">{t('tk.field.description')}<textarea rows={3} value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
                <label>{t('tk.field.location_id')}
                  <select value={edit.location_id} onChange={(e) => setEdit({ ...edit, location_id: e.target.value, device_id: '' })} required>
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
                <label>{t('tk.field.device_id')}
                  <select value={edit.device_id} onChange={(e) => setEdit({ ...edit, device_id: e.target.value })}>
                    <option value="">{t('tk.noDevice')}</option>
                    {devices.filter((d) => String(d.location_id) === String(edit.location_id)).map((d) => <option key={d.id} value={d.id}>{deviceName(d, (n) => typeLabel(t, n))}</option>)}
                  </select>
                </label>
                <label>{t('tk.field.category')}
                  <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{t(`tk.cat.${c}`)}</option>)}</select>
                </label>
                <label>{t('tk.field.priority')}
                  <select value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: e.target.value })}>{PRIORITIES.map((c) => <option key={c} value={c}>{t(`tk.priority.${c}`)}</option>)}</select>
                </label>
                <label>{t('tk.field.assignee_id')}
                  <select value={edit.assignee_id} onChange={(e) => setEdit({ ...edit, assignee_id: e.target.value })}>
                    <option value="">{t('tk.unassigned')}</option>
                    {staff.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                  </select>
                </label>
                <label>{t('tk.field.team_id')}
                  <select value={edit.team_id} onChange={(e) => setEdit({ ...edit, team_id: e.target.value })}>
                    <option value="">{t('tk.autoTeam')}</option>
                    {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </label>
                <label>{t('hs.everyDays')}<input type="number" min="1" max="3660" value={edit.interval_days} onChange={(e) => setEdit({ ...edit, interval_days: e.target.value })} required /></label>
                <label>{t('hs.firstRun')}<input type="date" value={edit.next_run_at} onChange={(e) => setEdit({ ...edit, next_run_at: e.target.value })} required /></label>
                <label className="tk-check"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />{t('hs.active')}</label>
              </>
            )}
          </form>
        </Modal>
      )}
    </div>
  );
}

export default HelpdeskSettings;
