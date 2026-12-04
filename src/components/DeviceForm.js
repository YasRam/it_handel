import React from 'react';
import { DEVICE_STATUSES } from '../constants';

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
};

function DeviceForm({ device, deviceTypes, locations = [], places = [], onSubmit, onCancel, submitLabel = 'Add Device', placeRequired = true }) {
  const [form, setForm] = React.useState(() => ({
    ...emptyDevice,
    ...(device || {}),
    place_id: device?.place_id ? String(device.place_id) : '',
  }));

  React.useEffect(() => {
    setForm(device ? { ...emptyDevice, ...device, place_id: device.place_id ? String(device.place_id) : '' } : { ...emptyDevice });
  }, [device?.id ?? 'new']);

  const handleChange = (field) => (e) => {
    const { value } = e.target;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.type.trim()) return;
    const payload = { ...form };
    payload.place_id = form.place_id ? parseInt(form.place_id, 10) : null;
    onSubmit(payload);
    if (!device?.id) setForm(emptyDevice);
  };

  const types = deviceTypes?.length ? deviceTypes : [];

  return (
    <form onSubmit={handleSubmit} className="device-form">
      <div className="form-row">
        <label>
          Type <span className="required">*</span>
          <select value={form.type} onChange={handleChange('type')} required>
            <option value="">Select type</option>
            {types.map((t) => (
              <option key={t.id} value={t.name}>{t.name}</option>
            ))}
          </select>
        </label>
        <label>
          User (optional)
          <input
            type="text"
            value={form.user}
            onChange={handleChange('user')}
            placeholder="e.g. John Doe"
          />
        </label>
      </div>
      <div className="form-row">
        <label>
          Model
          <input
            type="text"
            value={form.model}
            onChange={handleChange('model')}
            placeholder="e.g. MacBook Pro 14"
          />
        </label>
        <label>
          Serial Number
          <input
            type="text"
            value={form.serial_number}
            onChange={handleChange('serial_number')}
            placeholder="Serial number"
          />
        </label>
      </div>
      <div className="form-row">
        <label>
          Status
          <select value={form.status} onChange={handleChange('status')}>
            {DEVICE_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </label>
        <label>
          Place {placeRequired && <span className="required">*</span>}
          <select value={form.place_id} onChange={handleChange('place_id')} required={placeRequired}>
            <option value="">Select place</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {locations.find((l) => l.id === p.location_id)?.name || ''} — {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-row">
        <label>
          Purchase Date
          <input
            type="date"
            value={form.purchase_date}
            onChange={handleChange('purchase_date')}
          />
        </label>
      </div>
      <label className="form-full">
        Notes
        <textarea
          value={form.notes}
          onChange={handleChange('notes')}
          placeholder="Additional notes..."
          rows={3}
        />
      </label>
      <div className="form-actions">
        <button type="submit" className="add-btn">{submitLabel}</button>
        {onCancel && (
          <button type="button" className="cancel-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export default DeviceForm;
