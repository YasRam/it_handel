import React, { useState } from 'react';
import { approveDecommissioning, requestDecommissioning } from '../api/deviceApi';

function DecommissioningForm({ device, onSuccess, onCancel, onError, isAdmin }) {
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [form, setForm] = useState({
    technical_condition: '',
    reason_for_decommissioning: '',
    decommissioning_date: new Date().toISOString().slice(0, 10),
  });

  const handleChange = (field) => (e) => {
    const { value } = e.target;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (isAdmin) {
        const updated = await approveDecommissioning(device.id, form);
        onSuccess?.(updated);
      } else {
        await requestDecommissioning(device.id, form);
        setSubmitSuccess(true);
        setTimeout(() => onSuccess?.(null), 1500);
        return;
      }
    } catch (err) {
      onError?.(err.message);
    }
  };

  const deviceLabel = [device.type, device.model, device.serial_number].filter(Boolean).join(' - ');

  if (submitSuccess) {
    return (
      <div className="decommissioning-form-container">
        <p className="decommission-success-msg">Request submitted successfully. An admin will review it.</p>
      </div>
    );
  }

  return (
    <div className="decommissioning-form-container">
      <h3>{isAdmin ? 'Approve Decommissioning' : 'Request Decommissioning'}</h3>
      <p className="decommissioning-device-label">{deviceLabel}</p>

      <form onSubmit={handleSubmit} className="device-form">
        <label className="form-full">
          Technical Condition
          <textarea
            value={form.technical_condition}
            onChange={handleChange('technical_condition')}
            placeholder="Describe the current technical condition of the equipment..."
            rows={3}
          />
        </label>
        <label className="form-full">
          Reason for Decommissioning
          <textarea
            value={form.reason_for_decommissioning}
            onChange={handleChange('reason_for_decommissioning')}
            placeholder="Explain the reason for decommissioning..."
            rows={3}
          />
        </label>
        <label className="form-full">
          Decommissioning Date
          <input
            type="date"
            value={form.decommissioning_date}
            onChange={handleChange('decommissioning_date')}
          />
        </label>
        <div className="form-actions">
          <button type="submit" className="add-btn">
            {isAdmin ? 'Approve Decommissioning' : 'Submit Request'}
          </button>
          <button type="button" className="cancel-btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

export default DecommissioningForm;
