import React, { useState } from 'react';
import { changePassword } from '../api/authApi';
import { useI18n } from '../i18n';
import LanguageSwitcher from './LanguageSwitcher';

/**
 * Change-password form. With `forced` it is a full screen shown before anything else
 * (new account or admin reset); otherwise it is a small panel the user can close.
 */
function ChangePassword({ forced = false, onDone, onCancel, onLogout }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) {
      setError(t('account.mismatch'));
      return;
    }
    try {
      setSaving(true);
      const { user } = await changePassword(current, next);
      onDone?.(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const form = (
    <form onSubmit={handleSubmit} className="login-form">
      {error && <div className="device-types-error" role="alert">{error}</div>}
      <label>
        {t('account.current')}
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </label>
      <label>
        {t('account.new')}
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required />
      </label>
      <label>
        {t('account.confirm')}
        <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
      </label>
      <button type="submit" className="add-btn" disabled={saving}>{t('account.save')}</button>
      {forced && onLogout && (
        <button type="button" className="cancel-btn" onClick={onLogout}>{t('app.logout')}</button>
      )}
      {!forced && onCancel && (
        <button type="button" className="cancel-btn" onClick={onCancel}>{t('common.cancel')}</button>
      )}
    </form>
  );

  if (!forced) {
    return (
      <section className="account-panel" aria-label={t('account.change')}>
        <h3>{t('account.change')}</h3>
        {form}
      </section>
    );
  }
  return (
    <div className="login-container">
      <div className="login-card">
        <LanguageSwitcher />
        <h1>{t('account.change')}</h1>
        <p className="login-subtitle">{t('account.forcedHint')}</p>
        {form}
      </div>
    </div>
  );
}

export default ChangePassword;
