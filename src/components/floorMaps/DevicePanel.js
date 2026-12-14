import React, { useState } from 'react';
import Modal from './Modal';
import { DeviceIcon } from './icons';
import { typeLabel, fieldLabel } from '../../i18n';
import { NET_TYPES, STATUSES, SPEC_SUGGESTIONS, allowedParents, networkSources } from './model';

/** Edit form for the map-related details of a device. */
export function DeviceEditModal({ device, types, locationDevices, names, t, onSave, onClose }) {
  const isNew = !device.id;
  const [f, setF] = useState(() => ({
    type: device.type || 'pc',
    label: device.label || '',
    status: device.status || 'active',
    model: device.model || '',
    serial_number: device.serial_number || '',
    user: device.user || '',
    notes: device.notes || '',
    net_type: device.net_type || '',
    net_via_id: device.net_via_id || '',
    specs: device.specs?.length ? device.specs : [],
  }));
  const set = (k) => (e) => { const { value } = e.target; setF((p) => ({ ...p, [k]: value })); };
  const category = types.find((x) => x.name === f.type)?.category || 'other';
  const canNet = category !== 'network';
  const sources = networkSources(device, locationDevices);

  const setSpec = (i, k, v) => setF((p) => ({ ...p, specs: p.specs.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }));
  const addSpec = (key = '') => setF((p) => ({ ...p, specs: [...p.specs, { key, value: '' }] }));
  const submit = (e) => {
    e.preventDefault();
    const body = {
      type: f.type,
      label: f.label,
      status: f.status,
      model: f.model,
      serial_number: f.serial_number,
      user: f.user,
      notes: f.notes,
    };
    if (!isNew) {
      body.net_type = canNet && f.net_type ? f.net_type : null;
      body.net_via_id = canNet && f.net_via_id ? Number(f.net_via_id) : null;
      if (category === 'main') body.specs = f.specs.filter((s) => s.key.trim() && s.value.trim());
    }
    onSave(body);
  };
  const byCategory = ['main', 'dependent', 'network', 'other'];

  return (
    <Modal
      title={isNew ? t('maps.addDevice') : t('maps.editDevice')}
      onClose={onClose}
      wide
      footer={(
        <>
          <button type="submit" form="fm-device-form" className="add-btn">{isNew ? t('maps.saveAndPlace') : t('common.save')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <form id="fm-device-form" className="fm-form" onSubmit={submit}>
        <label>{t('maps.type')}
          <select value={f.type} onChange={set('type')}>
            {byCategory.map((c) => (
              <optgroup key={c} label={t(`category.${c}`)}>
                {types.filter((x) => x.category === c).map((x) => <option key={x.id} value={x.name}>{typeLabel(t, x.name)}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label>{t('maps.label')}
          <input value={f.label} onChange={set('label')} placeholder={t('maps.labelHint')} maxLength={100} />
        </label>
        <label>{t('maps.status')}
          <select value={f.status} onChange={set('status')}>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </select>
        </label>
        <label>{t('maps.model')}<input value={f.model} onChange={set('model')} maxLength={200} /></label>
        <label>{t('maps.serial')}<input value={f.serial_number} onChange={set('serial_number')} dir="ltr" maxLength={200} /></label>
        <label>{t('maps.user')}<input value={f.user} onChange={set('user')} maxLength={200} /></label>
        {!isNew && canNet && (
          <fieldset className="fm-wide">
            <legend>{t('maps.internet')}</legend>
            <div className="fm-form">
              <label>{t('maps.netType')}
                <select value={f.net_type} onChange={set('net_type')}>
                  <option value="">{t('maps.notSet')}</option>
                  {NET_TYPES.map((n) => <option key={n} value={n}>{t(`net.${n}`)}</option>)}
                </select>
              </label>
              <label>{t('maps.netVia')}
                <select value={f.net_via_id} onChange={set('net_via_id')}>
                  <option value="">—</option>
                  {sources.map((d) => <option key={d.id} value={d.id}>{names[d.id]}{d.place_id !== device.place_id ? ` — ${d.place_name}` : ''}</option>)}
                </select>
              </label>
            </div>
          </fieldset>
        )}
        {!isNew && category === 'main' && (
          <fieldset className="fm-wide">
            <legend>{t('maps.specs')}</legend>
            {f.specs.map((s, i) => (
              <div className="fm-spec" key={i}>
                <input value={s.key} onChange={(e) => setSpec(i, 'key', e.target.value)} placeholder={t('maps.specName')} aria-label={t('maps.specName')} list="fm-spec-keys" maxLength={100} />
                <input value={s.value} onChange={(e) => setSpec(i, 'value', e.target.value)} placeholder={t('maps.specValue')} aria-label={t('maps.specValue')} maxLength={500} />
                <button type="button" className="cancel-btn" onClick={() => setF((p) => ({ ...p, specs: p.specs.filter((_, j) => j !== i) }))} aria-label={t('common.remove')}>×</button>
              </div>
            ))}
            <div className="fm-row">
              <button type="button" className="cancel-btn" onClick={() => addSpec()}>+ {t('maps.addSpec')}</button>
              {!f.specs.length && <button type="button" className="cancel-btn" onClick={() => setF((p) => ({ ...p, specs: SPEC_SUGGESTIONS.map((k) => ({ key: t(`spec.${k}`), value: '' })) }))}>{t('maps.specTemplate')}</button>}
            </div>
            <datalist id="fm-spec-keys">{SPEC_SUGGESTIONS.map((k) => <option key={k} value={t(`spec.${k}`)} />)}</datalist>
          </fieldset>
        )}
        <label className="fm-wide">{t('maps.notes')}<textarea value={f.notes} onChange={set('notes')} rows={2} maxLength={2000} /></label>
      </form>
    </Modal>
  );
}

function ComponentModal({ device, t, onSave, onClose }) {
  const [f, setF] = useState({ name: '', kind: 'internal', spec: '', serial_number: '', install: !!device });
  const set = (k) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setF((p) => {
      const next = { ...p, [k]: value };
      if (k === 'name') {
        if (/mouse|keyboard|webcam|headset|ماوس|كيبورد|كاميرا|سماعة/i.test(value)) next.kind = 'external';
        else if (/ram|disk|ssd|hdd|card|رامات|هارد|كارت/i.test(value)) next.kind = 'internal';
      }
      return next;
    });
  };
  return (
    <Modal
      title={t('maps.newComponent')}
      onClose={onClose}
      footer={(
        <>
          <button type="submit" form="fm-comp-form" className="add-btn">{t('common.add')}</button>
          <button type="button" className="cancel-btn" onClick={onClose}>{t('common.cancel')}</button>
        </>
      )}
    >
      <form id="fm-comp-form" className="fm-form" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) onSave(f); }}>
        <label>{t('maps.componentName')}<input value={f.name} onChange={set('name')} placeholder={t('maps.componentHint')} required maxLength={100} /></label>
        <label>{t('maps.componentKind')}
          <select value={f.kind} onChange={set('kind')}>
            <option value="internal">{t('component.internal')}</option>
            <option value="external">{t('component.external')}</option>
          </select>
        </label>
        <label>{t('maps.componentSpec')}<input value={f.spec} onChange={set('spec')} placeholder="8GB DDR4" maxLength={200} /></label>
        <label>{t('maps.serial')}<input value={f.serial_number} onChange={set('serial_number')} dir="ltr" maxLength={200} /></label>
        {device && (
          <label className="fm-check fm-wide"><input type="checkbox" checked={f.install} onChange={set('install')} /> {t('maps.installOn', { name: device.name })}</label>
        )}
      </form>
    </Modal>
  );
}

/** Side panel: details of the selected device(s) and the actions available on them. */
function DevicePanel({
  selected, devices, locationDevices, components, names, canEdit, isAdmin, t,
  onPick, onClear, onTickets, onEdit, onPlace, onMoveToMap, onUnplace, onDelete,
  onLink, onUnlink, onMount, onUnmount, onCreateComponent,
}) {
  const [compFor, setCompFor] = useState(null);
  const [mountId, setMountId] = useState('');
  const [parentId, setParentId] = useState('');
  const byId = Object.fromEntries(locationDevices.map((d) => [d.id, d]));
  const onMapById = Object.fromEntries(devices.map((d) => [d.id, d]));
  const link = (id) => (
    <button type="button" className="fm-link" onClick={() => onPick(id)}>
      {names[id]}{byId[id] && onMapById[id] === undefined ? ` (${byId[id].place_name})` : ''}
    </button>
  );

  if (selected.size > 1) {
    const list = [...selected].map((id) => onMapById[id]).filter(Boolean);
    return (
      <div className="fm-card" aria-live="polite">
        <div className="fm-dh"><h2>{t('maps.selectedCount', { n: list.length })}</h2><button type="button" className="cancel-btn fm-x" onClick={onClear} aria-label={t('maps.clearSelection')}>×</button></div>
        <ul className="fm-list">
          {list.map((d) => <li key={d.id}><DeviceIcon device={d} /><span className="fm-grow">{names[d.id]}</span><button type="button" className="cancel-btn" onClick={() => onPick(d.id)}>{t('common.open')}</button></li>)}
        </ul>
      </div>
    );
  }
  const d = selected.size === 1 ? onMapById[[...selected][0]] : null;
  if (!d) return <div className="fm-card fm-muted" aria-live="polite">{t('maps.pickHint')}</div>;

  const installed = components.filter((c) => c.device_id === d.id);
  const free = components.filter((c) => !c.device_id);
  const dependents = devices.filter((x) => (x.parents || []).includes(d.id));
  const parents = (d.parents || []).filter((id) => byId[id]);
  const candidates = allowedParents(d, locationDevices).filter((x) => !parents.includes(x.id));
  const nearest = d.map_x == null ? null : devices
    .filter((x) => candidates.some((c) => c.id === x.id) && x.map_x != null)
    .sort((a, b) => Math.hypot(a.map_x - d.map_x, a.map_y - d.map_y) - Math.hypot(b.map_x - d.map_x, b.map_y - d.map_y))[0];
  const connected = devices.filter((x) => x.net_via_id === d.id || (x.parents || []).includes(d.id));

  return (
    <div className="fm-card" aria-live="polite">
      <div className="fm-dh">
        <span className="fm-ib"><DeviceIcon device={d} /></span>
        <div className="fm-grow"><h2>{names[d.id]}</h2><p className="fm-sub">{typeLabel(t, d.type)} · {t(`category.${d.category}`)}</p></div>
        <button type="button" className="cancel-btn fm-x" onClick={onClear} aria-label={t('common.close')}>×</button>
      </div>
      <dl className="fm-kv">
        <dt>{t('maps.status')}</dt><dd><span className={`fm-st st-${d.status}`}>{t(`status.${d.status}`)}</span>{d.map_x == null && <em className="fm-tag is-warn">{t('maps.notOnMap')}</em>}</dd>
        {d.model && <><dt>{t('maps.model')}</dt><dd>{d.model}</dd></>}
        <dt>{t('maps.serial')}</dt><dd dir="ltr">{d.serial_number || '—'}</dd>
        {d.user && <><dt>{t('maps.user')}</dt><dd>{d.user}</dd></>}
        {d.notes && <><dt>{t('maps.notes')}</dt><dd>{d.notes}</dd></>}
      </dl>

      {onTickets && (
        <section className="fm-sec">
          <h3>{t('maps.tickets')}</h3>
          <p className="fm-sub">{d.open_tickets > 0 ? t('maps.openTickets', { n: d.open_tickets }) : t('maps.noOpenTickets')}</p>
          <div className="fm-row-actions">
            <button type="button" className="add-btn" onClick={() => onTickets(d, true)}>{t('maps.reportProblem')}</button>
            <button type="button" className="cancel-btn" onClick={() => onTickets(d, false)}>{t('maps.viewTickets')}</button>
          </div>
        </section>
      )}

      {d.category !== 'network' && (
        <section className="fm-sec">
          <h3>{t('maps.internet')}</h3>
          <span className="fm-chip">{d.net_type ? t(`net.${d.net_type}`) : t('maps.notSet')}</span>
          {d.net_via_id && byId[d.net_via_id] && <> {t('maps.via')} {link(d.net_via_id)}</>}
        </section>
      )}

      {d.category !== 'main' && d.specs?.length > 0 && (
        <section className="fm-sec">
          <h3>{t('maps.specs')}</h3>
          <dl className="fm-kv">{d.specs.map((s, i) => <React.Fragment key={i}><dt>{fieldLabel(t, s.key)}</dt><dd>{s.value}</dd></React.Fragment>)}</dl>
        </section>
      )}
      {d.category === 'main' && (
        <>
          <section className="fm-sec">
            <h3>{t('maps.specs')}</h3>
            {d.specs?.length
              ? <dl className="fm-kv">{d.specs.map((s, i) => <React.Fragment key={i}><dt>{fieldLabel(t, s.key)}</dt><dd>{s.value}</dd></React.Fragment>)}</dl>
              : <p className="fm-muted">{t('maps.noSpecs')}</p>}
          </section>
          <section className="fm-sec">
            <h3>{t('maps.components')} ({installed.length})</h3>
            <ul className="fm-list">
              {installed.map((c) => (
                <li key={c.id}>
                  <span className="fm-grow">{c.name}<small>{t(`component.${c.kind}`)}{c.spec ? ` · ${c.spec}` : ''}{c.serial_number ? ` · ${c.serial_number}` : ''}</small></span>
                  {canEdit && <button type="button" className="cancel-btn" onClick={() => onUnmount(c)}>{t('maps.uninstall')}</button>}
                </li>
              ))}
              {!installed.length && <li className="fm-muted">{t('maps.noComponents')}</li>}
            </ul>
            {canEdit && (
              <div className="fm-row">
                {free.length > 0 && (
                  <>
                    <select value={mountId} onChange={(e) => setMountId(e.target.value)} aria-label={t('maps.fromInventory')}>
                      <option value="">{t('maps.fromInventory')}</option>
                      {free.map((c) => <option key={c.id} value={c.id}>{c.name}{c.spec ? ` — ${c.spec}` : ''}</option>)}
                    </select>
                    <button type="button" className="add-btn" disabled={!mountId} onClick={() => { onMount(Number(mountId), d); setMountId(''); }}>{t('maps.install')}</button>
                  </>
                )}
                <button type="button" className="cancel-btn" onClick={() => setCompFor({ ...d, name: names[d.id] })}>+ {t('maps.newComponent')}</button>
              </div>
            )}
          </section>
          <section className="fm-sec">
            <h3>{t('maps.dependents')} ({dependents.length})</h3>
            <ul className="fm-list">
              {dependents.map((x) => <li key={x.id}><DeviceIcon device={x} /><span className="fm-grow">{link(x.id)}</span>{canEdit && onMapById[x.id] && <button type="button" className="cancel-btn" onClick={() => onUnlink(onMapById[x.id], d.id)}>{t('maps.unlink')}</button>}</li>)}
              {!dependents.length && <li className="fm-muted">{t('maps.noDependents')}</li>}
            </ul>
          </section>
        </>
      )}

      {(d.category === 'dependent' || d.category === 'network') && (
        <section className="fm-sec">
          <h3>{d.category === 'network' ? t('maps.uplink') : t('maps.dependsOn')} ({parents.length})</h3>
          <ul className="fm-list">
            {parents.map((id) => <li key={id}><DeviceIcon device={byId[id]} /><span className="fm-grow">{link(id)}</span>{canEdit && <button type="button" className="cancel-btn" onClick={() => onUnlink(d, id)}>{t('maps.unlink')}</button>}</li>)}
            {!parents.length && <li className="fm-muted">{t('maps.notLinked')}</li>}
          </ul>
          {canEdit && (
            <div className="fm-row">
              {candidates.length > 0 ? (
                <>
                  <select value={parentId} onChange={(e) => setParentId(e.target.value)} aria-label={t('maps.linkTo')}>
                    <option value="">{t('maps.linkTo')}</option>
                    {candidates.map((x) => <option key={x.id} value={x.id}>{names[x.id]}{x.place_id !== d.place_id ? ` — ${x.place_name}` : ''}</option>)}
                  </select>
                  <button type="button" className="add-btn" disabled={!parentId} onClick={() => { onLink(d, Number(parentId)); setParentId(''); }}>{t('maps.link')}</button>
                </>
              ) : <span className="fm-muted">{t('maps.noLinkCandidates')}</span>}
              {nearest && <button type="button" className="cancel-btn" onClick={() => onLink(d, nearest.id)}>{t('maps.linkNearest', { name: names[nearest.id] })}</button>}
            </div>
          )}
        </section>
      )}

      {d.category === 'network' && (
        <section className="fm-sec">
          <h3>{t('maps.connected')} ({connected.length})</h3>
          <ul className="fm-list">
            {connected.map((x) => <li key={x.id}><DeviceIcon device={x} /><span className="fm-grow">{link(x.id)}</span></li>)}
            {!connected.length && <li className="fm-muted">{t('maps.noConnected')}</li>}
          </ul>
        </section>
      )}

      {canEdit ? (
        <div className="fm-acts">
          <button type="button" className="cancel-btn" onClick={() => onEdit(d)}>{t('common.edit')}</button>
          <button type="button" className="cancel-btn" onClick={() => onPlace([d.id])}>{d.map_x == null ? t('maps.putOnMap') : t('maps.pickNewSpot')}</button>
          <button type="button" className="cancel-btn" onClick={() => onMoveToMap([d.id])}>{t('maps.moveToMap')}</button>
          {d.map_x != null && <button type="button" className="cancel-btn" onClick={() => onUnplace([d.id])}>{t('maps.removeFromMap')}</button>}
          {isAdmin && <button type="button" className="cancel-btn fm-danger" onClick={() => onDelete([d.id])}>{t('common.delete')}</button>}
        </div>
      ) : <p className="fm-muted fm-sec">{t('maps.viewOnly')}</p>}

      {compFor && (
        <ComponentModal
          device={compFor}
          t={t}
          onClose={() => setCompFor(null)}
          onSave={(f) => { onCreateComponent({ name: f.name, kind: f.kind, spec: f.spec, serial_number: f.serial_number, device_id: f.install ? d.id : null }); setCompFor(null); }}
        />
      )}
    </div>
  );
}

export { ComponentModal };
export default DevicePanel;
