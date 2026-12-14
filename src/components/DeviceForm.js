import React from 'react';
import { DEVICE_STATUSES } from '../constants';
import { useI18n, typeLabel, fieldLabel } from '../i18n';

const emptyDevice = {
  type: '',
  model: '',
  serial_number: '',
  user: '',
  status: 'active',
  location: '',
  place_id: '',
  purchase_date: '',
  notes: '',
  specs: {},
};

function DeviceForm({ device, deviceTypes, locations = [], places = [], onSubmit, onCancel, submitLabel, placeRequired = true }) {
  const { t } = useI18n();
  const [form, setForm] = React.useState(() => ({
    ...emptyDevice,
    ...(device || {}),
    place_id: device?.place_id ? String(device.place_id) : '',
  }));

  // Reset the form only when switching to another device (not on every parent re-render).
  const deviceKey = device?.id ?? 'new';
  const deviceRef = React.useRef(device);
  deviceRef.current = device;
  React.useEffect(() => {
    const d = deviceRef.current;
    setForm(d ? { ...emptyDevice, ...d, place_id: d.place_id ? String(d.place_id) : '' } : { ...emptyDevice });
  }, [deviceKey]);

  const handleChange = (field) => (e) => {
    const { value } = e.target;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const types = deviceTypes?.length ? deviceTypes : [];
  // Extra fields defined on the chosen type; values live in form.specs (key -> value).
  const typeFields = types.find((dt) => dt.name === form.type)?.fields || [];
  const setSpec = (key) => (e) => {
    const { value } = e.target;
    setForm((prev) => ({ ...prev, specs: { ...(prev.specs || {}), [key]: value } }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.type.trim()) return;
    const { specs, ...payload } = form;
    payload.place_id = form.place_id ? parseInt(form.place_id, 10) : null;
    if (typeFields.length) payload.fields = Object.fromEntries(typeFields.map((f) => [f.key, (specs || {})[f.key] ?? '']));
    onSubmit(payload);
    if (!device?.id) setForm(emptyDevice);
  };

  return (
    <form onSubmit={handleSubmit} className="device-form">
      <div className="form-row">
        <label>
          {t('device.type')} <span className="required">*</span>
          <select value={form.type} onChange={handleChange('type')} required>
            <option value="">{t('device.selectType')}</option>
            {types.map((dt) => (
              <option key={dt.id} value={dt.name}>{typeLabel(t, dt.name)}</option>
            ))}
          </select>
        </label>
        <label>
          {t('device.userOptional')}
          <input
            type="text"
            value={form.user}
            onChange={handleChange('user')}
            placeholder={t('device.userHint')}
          />
        </label>
      </div>
      <div className="form-row">
        <label>
          {t('device.model')}
          <input
            type="text"
            value={form.model}
            onChange={handleChange('model')}
            placeholder={t('device.modelHint')}
          />
        </label>
        <label>
          {t('device.serial')}
          <input
            type="text"
            value={form.serial_number}
            onChange={handleChange('serial_number')}
            placeholder={t('device.serialHint')}
          />
        </label>
      </div>
      <div className="form-row">
        <label>
          {t('device.status')}
          <select value={form.status} onChange={handleChange('status')}>
            {DEVICE_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>{t(`status.${s.value}`)}</option>
            ))}
          </select>
        </label>
        <label>
          {t('device.place')} {placeRequired && <span className="required">*</span>}
          <select value={form.place_id} onChange={handleChange('place_id')} required={placeRequired}>
            <option value="">{t('device.selectPlace')}</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {locations.find((l) => l.id === p.location_id)?.name || ''} — {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {typeFields.length > 0 && (
        <fieldset className="device-extra-fields">
          <legend>{t('device.extraFields', { type: typeLabel(t, form.type) })}</legend>
          <div className="form-row">
            {typeFields.map((f) => {
              const label = fieldLabel(t, f.key);
              const value = (form.specs || {})[f.key] ?? '';
              return (
                <label key={f.key}>
                  {label} {f.required && <span className="required">*</span>}
                  {f.kind === 'select' ? (
                    <select value={value} onChange={setSpec(f.key)} required={f.required}>
                      <option value="">{t('device.choose')}</option>
                      {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      type={f.kind === 'number' ? 'number' : f.kind === 'date' ? 'date' : 'text'}
                      step={f.kind === 'number' ? 'any' : undefined}
                      value={value}
                      onChange={setSpec(f.key)}
                      required={f.required}
                      maxLength={500}
                    />
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="form-row">
        <label>
          {t('device.purchaseDate')}
          <input
            type="date"
            value={form.purchase_date}
            onChange={handleChange('purchase_date')}
          />
        </label>
      </div>
      <label className="form-full">
        {t('device.notes')}
        <textarea
          value={form.notes}
          onChange={handleChange('notes')}
          placeholder={t('device.notesHint')}
          rows={3}
        />
      </label>
      <div className="form-actions">
        <button type="submit" className="add-btn">{submitLabel || t('device.add')}</button>
        {onCancel && (
          <button type="button" className="cancel-btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

export default DeviceForm;
