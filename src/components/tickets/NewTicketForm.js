import React, { useEffect, useState } from 'react';
import { useI18n, typeLabel } from '../../i18n';
import { useAuth } from '../../context/AuthContext';
import Modal from '../floorMaps/Modal';
import { createTicket, addComment, searchKb, listTicketDevices, getArticle } from '../../api/ticketApi';
import { TYPES, PRIORITIES, CATEGORIES, deviceName, filesTooBig, MAX_FILE_MB } from './ticketUtils';

/** Form to open a ticket. Suggests knowledge-base articles that match the title while typing. */
function NewTicketForm({ initial, meta, locations, onClose, onCreated, onError }) {
  const { t } = useI18n();
  const { user, isAdmin, isProvider } = useAuth();
  const staff = isAdmin || isProvider;
  const [f, setF] = useState({
    title: '', description: '', type: 'incident', category: 'other', priority: 'medium',
    device_id: initial?.device_id || '', location_id: staff ? '' : (user.location_id || ''),
    requester_id: '', assignee_id: '', team_id: '', ...initial,
  });
  const [files, setFiles] = useState([]);
  const [devices, setDevices] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [article, setArticle] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { const { value } = e.target; setF((p) => ({ ...p, [k]: value })); };

  useEffect(() => { listTicketDevices().then(setDevices).catch(() => {}); }, []);
  // A device picked first fills the location.
  useEffect(() => {
    if (!f.device_id) return;
    const d = devices.find((x) => String(x.id) === String(f.device_id));
    if (d?.location_id && staff) setF((p) => ({ ...p, location_id: String(d.location_id) }));
  }, [f.device_id, devices, staff]);
  useEffect(() => {
    if (f.title.trim().length < 3) { setSuggestions([]); return undefined; }
    const timer = setTimeout(() => searchKb({ q: f.title, limit: 3 }).then(setSuggestions).catch(() => {}), 350);
    return () => clearTimeout(timer);
  }, [f.title]);

  const shownDevices = devices.filter((d) => !f.location_id || String(d.location_id) === String(f.location_id));

  const submit = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    const maxMb = meta?.maxUploadMb || MAX_FILE_MB;
    if (filesTooBig(files, maxMb)) { onError(new Error(t('tk.fileTooBig', { mb: maxMb }))); return; }
    setSaving(true);
    try {
      const body = { title: f.title, description: f.description, type: f.type, category: f.category, priority: f.priority, device_id: f.device_id || null };
      if (staff) Object.assign(body, { location_id: f.location_id || null, requester_id: f.requester_id || null, assignee_id: f.assignee_id || null, team_id: f.team_id || null });
      const ticket = await createTicket(body);
      if (files.length) await addComment(ticket.id, { body: '', files });
      onCreated(ticket);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const types = staff ? TYPES : ['incident', 'service_request'];

  return (
    <Modal
      title={t('tk.new')}
      onClose={onClose}
      wide
      footer={(
        <>
          <button type="submit" form="tk-new-form" className="add-btn" disabled={saving || !f.title.trim()}>{t('tk.create')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <form id="tk-new-form" className="tk-form" onSubmit={submit}>
        <label className="tk-wide">{t('tk.field.title')}
          <input value={f.title} onChange={set('title')} maxLength={200} required placeholder={t('tk.titlePlaceholder')} />
        </label>
        {suggestions.length > 0 && (
          <div className="tk-suggest tk-wide" aria-live="polite">
            <strong>{t('tk.kbMayHelp')}</strong>
            <ul>
              {suggestions.map((a) => (
                <li key={a.id}><button type="button" className="tk-link" onClick={() => getArticle(a.id).then(setArticle).catch(onError)}>{a.title}</button></li>
              ))}
            </ul>
          </div>
        )}
        <label className="tk-wide">{t('tk.field.description')}
          <textarea value={f.description} onChange={set('description')} rows={5} placeholder={t('tk.descPlaceholder')} />
        </label>
        <label>{t('tk.field.type')}
          <select value={f.type} onChange={set('type')}>{types.map((x) => <option key={x} value={x}>{t(`tk.type.${x}`)}</option>)}</select>
        </label>
        <label>{t('tk.field.category')}
          <select value={f.category} onChange={set('category')}>{CATEGORIES.map((x) => <option key={x} value={x}>{t(`tk.cat.${x}`)}</option>)}</select>
        </label>
        <label>{t('tk.field.priority')}
          <select value={f.priority} onChange={set('priority')}>{PRIORITIES.map((x) => <option key={x} value={x}>{t(`tk.priority.${x}`)}</option>)}</select>
        </label>
        {staff && (
          <label>{t('tk.field.location_id')}
            <select value={f.location_id} onChange={set('location_id')}>
              <option value="">{t('common.selectLocation')}</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
        <label>{t('tk.field.device_id')}
          <select value={f.device_id} onChange={set('device_id')}>
            <option value="">{t('tk.noDevice')}</option>
            {shownDevices.map((d) => <option key={d.id} value={d.id}>{deviceName(d, (n) => typeLabel(t, n))}{d.place_name ? ` (${d.place_name})` : ''}</option>)}
          </select>
        </label>
        {staff && (
          <>
            <label>{t('tk.field.requester_id')}
              <select value={f.requester_id} onChange={set('requester_id')}>
                <option value="">{t('tk.me')}</option>
                {(meta?.users || []).map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </label>
            <label>{t('tk.field.assignee_id')}
              <select value={f.assignee_id} onChange={set('assignee_id')}>
                <option value="">{t('tk.unassigned')}</option>
                {(meta?.staff || []).map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </label>
            <label>{t('tk.field.team_id')}
              <select value={f.team_id} onChange={set('team_id')}>
                <option value="">{t('tk.autoTeam')}</option>
                {(meta?.teams || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          </>
        )}
        <label className="tk-wide">{t('tk.attach')}
          <input type="file" multiple onChange={(e) => setFiles([...e.target.files].slice(0, 5))} />
        </label>
        {f.type === 'change' && <p className="tk-note tk-wide">{t('tk.changeNeedsApproval')}</p>}
      </form>
      {article && (
        <div className="tk-article-inline">
          <h4>{article.title}</h4>
          <div className="tk-article-body">{article.body}</div>
          <button type="button" className="tk-link" onClick={() => setArticle(null)}>{t('common.close')}</button>
        </div>
      )}
    </Modal>
  );
}

export default NewTicketForm;
