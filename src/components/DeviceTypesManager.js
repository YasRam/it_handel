import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  fetchDeviceTypes, createDeviceType, updateDeviceType, deleteDeviceType, saveDeviceTypeOrder,
} from '../api/deviceTypeApi';
import { useI18n, dictionaries } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

const CATEGORIES = ['main', 'dependent', 'network', 'other'];
const FIELD_KINDS = ['text', 'number', 'date', 'select'];
const emptyField = () => ({ key: '', label_ar: '', label_en: '', kind: 'text', options: '', required: false });

/** Name of a type in one language: the saved name, else the built-in translation, else the internal name. */
const nameIn = (dt, lang) => dt[`name_${lang}`] || dictionaries[lang][`type.${dt.name}`] || dt.name;

/** Add/edit form: names in both languages, category, and the extra fields devices of this type fill in. */
function TypeForm({ type, busy, onSave, onCancel }) {
  const { t } = useI18n();
  const [f, setF] = useState(() => ({
    name_ar: type ? nameIn(type, 'ar') : '',
    name_en: type ? nameIn(type, 'en') : '',
    category: type?.category || 'other',
    fields: (type?.fields || []).map((x) => ({ ...x, options: (x.options || []).join(', ') })),
  }));
  const set = (k) => (e) => { const { value } = e.target; setF((p) => ({ ...p, [k]: value })); };
  const setField = (i, k, v) => setF((p) => ({ ...p, fields: p.fields.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const moveField = (i, d) => setF((p) => {
    const list = [...p.fields];
    const j = i + d;
    if (j < 0 || j >= list.length) return p;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...p, fields: list };
  });

  const submit = (e) => {
    e.preventDefault();
    if (!f.name_en.trim() && !f.name_ar.trim()) return;
    onSave({
      // Devices, icons and linking rules use the internal name, so an existing type keeps it;
      // a new type gets it from the English name.
      name: type ? type.name : (f.name_en.trim() || f.name_ar.trim()),
      name_ar: f.name_ar.trim(),
      name_en: f.name_en.trim(),
      category: f.category,
      fields: f.fields.filter((x) => x.label_ar.trim() || x.label_en.trim()).map((x) => ({
        key: x.key || undefined,
        label_ar: x.label_ar.trim(),
        label_en: x.label_en.trim(),
        kind: x.kind,
        options: x.kind === 'select' ? x.options : undefined,
        required: !!x.required,
      })),
    });
  };

  return (
    <form className="type-form" onSubmit={submit}>
      <h4>{type ? t('types.editNamed', { name: nameIn(type, t('lang.code')) }) : t('types.add')}</h4>
      <div className="form-row">
        <label>{t('types.nameAr')}<input dir="rtl" value={f.name_ar} onChange={set('name_ar')} maxLength={80} /></label>
        <label>{t('types.nameEn')}<input dir="ltr" value={f.name_en} onChange={set('name_en')} maxLength={50} /></label>
        <label>{t('types.category')}
          <select value={f.category} onChange={set('category')}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`)}</option>)}
          </select>
        </label>
      </div>
      <p className="device-types-subtitle">{t('types.categoryHint')}</p>

      <fieldset className="type-fields">
        <legend>{t('types.fields')}</legend>
        <p className="device-types-subtitle">{t('types.fieldsHint')}</p>
        {f.fields.map((x, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} className="type-field-row">
            <label>{t('types.fieldAr')}<input dir="rtl" value={x.label_ar} onChange={(e) => setField(i, 'label_ar', e.target.value)} maxLength={80} /></label>
            <label>{t('types.fieldEn')}<input dir="ltr" value={x.label_en} onChange={(e) => setField(i, 'label_en', e.target.value)} maxLength={80} /></label>
            <label>{t('types.fieldKind')}
              <select value={x.kind} onChange={(e) => setField(i, 'kind', e.target.value)}>
                {FIELD_KINDS.map((k) => <option key={k} value={k}>{t(`types.kind.${k}`)}</option>)}
              </select>
            </label>
            {x.kind === 'select' && (
              <label className="type-field-options">{t('types.fieldOptions')}
                <input value={x.options} onChange={(e) => setField(i, 'options', e.target.value)} placeholder={t('types.fieldOptionsHint')} />
              </label>
            )}
            <label className="type-field-check">
              <input type="checkbox" checked={!!x.required} onChange={(e) => setField(i, 'required', e.target.checked)} />
              {t('types.fieldRequired')}
            </label>
            <div className="type-field-actions">
              <button type="button" className="edit-btn" onClick={() => moveField(i, -1)} disabled={i === 0} aria-label={t('types.moveUp')}>▲</button>
              <button type="button" className="edit-btn" onClick={() => moveField(i, 1)} disabled={i === f.fields.length - 1} aria-label={t('types.moveDown')}>▼</button>
              <button type="button" className="delete-btn-small" onClick={() => setF((p) => ({ ...p, fields: p.fields.filter((_, j) => j !== i) }))} aria-label={t('types.removeField')}>×</button>
            </div>
          </div>
        ))}
        <button type="button" className="cancel-btn" onClick={() => setF((p) => ({ ...p, fields: [...p.fields, emptyField()] }))}>
          + {t('types.addField')}
        </button>
      </fieldset>

      <div className="form-actions">
        <button type="submit" className="add-btn" disabled={busy || (!f.name_en.trim() && !f.name_ar.trim())}>
          {busy ? t('common.saving') : t('common.save')}
        </button>
        <button type="button" className="cancel-btn" onClick={onCancel} disabled={busy}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

function DeviceTypesManager({ onError, onTypesChange }) {
  const [types, setTypes] = useState([]);
  const [editing, setEditing] = useState(null); // null, 'new' or a type
  const [loading, setLoading] = useState(true);
  const [localError, setLocalError] = useState(null);
  const [busy, setBusy] = useState(false);
  const { t } = useI18n();
  const columns = useMemo(() => ({
    order: (dt) => dt.position,
    ar: (dt) => nameIn(dt, 'ar'),
    en: (dt) => nameIn(dt, 'en'),
    category: (dt) => t(`category.${dt.category}`),
    fields: (dt) => (dt.fields || []).map((x) => x.label_ar || x.label_en).join(', '),
  }), [t]);
  const view = useTableView(types, columns);
  const manualOrder = !view.sort.key && !view.query;

  const report = useCallback((err, fallback) => {
    const msg = err.message || t(fallback);
    setLocalError(msg);
    onError?.(msg);
  }, [onError, t]);

  const loadTypes = useCallback(async () => {
    try {
      setLocalError(null);
      const data = await fetchDeviceTypes();
      setTypes(data);
      onTypesChange?.(data);
    } catch (err) {
      report(err, 'types.loadFailed');
    } finally {
      setLoading(false);
    }
  }, [onTypesChange, report]);

  useEffect(() => { loadTypes(); }, [loadTypes]);

  const save = async (body) => {
    try {
      setBusy(true);
      setLocalError(null);
      if (editing === 'new') await createDeviceType(body);
      else await updateDeviceType(editing.id, body);
      setEditing(null);
      await loadTypes();
    } catch (err) {
      report(err, editing === 'new' ? 'types.addFailed' : 'types.updateFailed');
    } finally {
      setBusy(false);
    }
  };

  const move = async (index, delta) => {
    const j = index + delta;
    if (j < 0 || j >= types.length) return;
    const next = [...types];
    [next[index], next[j]] = [next[j], next[index]];
    setTypes(next);
    try {
      await saveDeviceTypeOrder(next.map((x) => x.id));
      onTypesChange?.(next);
    } catch (err) {
      report(err, 'types.updateFailed');
      loadTypes();
    }
  };

  const handleDelete = async (dt) => {
    if (!window.confirm(t('types.confirmRemove', { name: nameIn(dt, t('lang.code')) }))) return;
    try {
      setLocalError(null);
      if (editing?.id === dt.id) setEditing(null);
      await deleteDeviceType(dt.id);
      await loadTypes();
    } catch (err) {
      report(err, 'types.removeFailed');
    }
  };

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
        <p className="device-types-subtitle">{t('types.subtitle')}</p>
      </div>

      {localError && <div className="device-types-error" role="alert">{localError}</div>}

      {editing ? (
        <TypeForm key={editing === 'new' ? 'new' : editing.id} type={editing === 'new' ? null : editing} busy={busy} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <button type="button" className="add-btn" onClick={() => setEditing('new')}>+ {t('types.add')}</button>
      )}

      {types.length > 0 && <TableSearch view={view} />}
      {types.length > 0 && !manualOrder && <p className="device-types-subtitle">{t('types.orderHint')}</p>}
      <div className="device-types-table-wrapper">
        {types.length === 0 ? (
          <p className="device-types-empty">{t('types.empty')}</p>
        ) : (
          <table className="device-types-table">
            <thead>
              <tr>
                <SortTh view={view} col="order">{t('types.order')}</SortTh>
                <SortTh view={view} col="ar">{t('types.nameAr')}</SortTh>
                <SortTh view={view} col="en">{t('types.nameEn')}</SortTh>
                <SortTh view={view} col="category">{t('types.category')}</SortTh>
                <SortTh view={view} col="fields">{t('types.fields')}</SortTh>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((dt) => {
                const index = types.indexOf(dt);
                const label = nameIn(dt, t('lang.code'));
                return (
                  <tr key={dt.id}>
                    <td className="type-order">
                      {manualOrder ? (
                        <>
                          <button type="button" className="edit-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={t('types.moveUpNamed', { name: label })}>▲</button>
                          <button type="button" className="edit-btn" onClick={() => move(index, 1)} disabled={index === types.length - 1} aria-label={t('types.moveDownNamed', { name: label })}>▼</button>
                        </>
                      ) : index + 1}
                    </td>
                    <td dir="rtl">{nameIn(dt, 'ar')}</td>
                    <td dir="ltr">{nameIn(dt, 'en')}</td>
                    <td>{t(`category.${dt.category}`)}</td>
                    <td>{(dt.fields || []).length ? (dt.fields || []).map((x) => (t('lang.code') === 'ar' ? x.label_ar || x.label_en : x.label_en || x.label_ar)).join('، ') : '—'}</td>
                    <td>
                      <div className="device-type-actions">
                        <button type="button" className="edit-btn" onClick={() => setEditing(dt)} aria-label={t('types.editNamed', { name: label })}>{t('common.edit')}</button>
                        <button type="button" className="delete-btn-small" onClick={() => handleDelete(dt)} aria-label={t('types.removeNamed', { name: label })}>×</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default DeviceTypesManager;
