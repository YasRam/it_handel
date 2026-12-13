import React, { useState } from 'react';
import { useI18n } from '../i18n';
import { forgotPassword, resetPassword } from '../api/authApi';
import LanguageSwitcher from './LanguageSwitcher';

const readResetToken = () => new URLSearchParams(window.location.search).get('reset') || '';

/** "Forgot password" (asks for a link by e-mail) and "set new password" (opened from that link). */
function PasswordHelp({ token, onBack }) {
  const { t } = useI18n();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async (e, action) => {
    e.preventDefault();
    setError(null);
    try {
      setBusy(true);
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const requestLink = (e) => run(e, async () => {
    const { emailEnabled } = await forgotPassword(identifier);
    setMessage(emailEnabled ? t('account.linkSent') : t('account.askAdmin'));
  });

  const setNewPassword = (e) => run(e, async () => {
    if (password !== confirm) throw new Error(t('account.mismatch'));
    await resetPassword(token, password);
    window.history.replaceState(null, '', window.location.pathname);
    setMessage(t('account.resetDone'));
  });

  return (
    <>
      <h1>{token ? t('account.setNew') : t('account.forgot')}</h1>
      {error && <div className="device-types-error" role="alert">{error}</div>}
      {message ? (
        <p className="login-subtitle" role="status">{message}</p>
      ) : token ? (
        <form onSubmit={setNewPassword} className="login-form">
          <label>
            {t('account.new')}
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
          </label>
          <label>
            {t('account.confirm')}
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
          </label>
          <button type="submit" className="add-btn" disabled={busy}>{t('account.save')}</button>
        </form>
      ) : (
        <form onSubmit={requestLink} className="login-form">
          <p className="login-subtitle">{t('account.forgotHint')}</p>
          <label>
            {t('account.identifier')}
            <input type="text" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required />
          </label>
          <button type="submit" className="add-btn" disabled={busy}>{t('account.sendLink')}</button>
        </form>
      )}
      <button type="button" className="link-btn" onClick={onBack}>{t('account.backToLogin')}</button>
    </>
  );
}

function Login({ onLogin, error, onClearError }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState(readResetToken);
  const [showHelp, setShowHelp] = useState(!!resetToken);
  const { t } = useI18n();

  const handleSubmit = async (e) => {
    e.preventDefault();
    onClearError?.();
    await onLogin(username, password);
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <LanguageSwitcher />
        {showHelp ? (
          <PasswordHelp token={resetToken} onBack={() => { setShowHelp(false); setResetToken(''); }} />
        ) : (
        <>
        <h1>{t('login.title')}</h1>
        <p className="login-subtitle">{t('login.subtitle')}</p>

        {error && (
          <div className="device-types-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="login-form">
          <label>
            {t('login.username')}
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t('login.usernameHint')}
              autoComplete="username"
              required
            />
          </label>
          <label>
            {t('login.password')}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" className="add-btn">
            {t('login.submit')}
          </button>
        </form>
        <button type="button" className="link-btn" onClick={() => setShowHelp(true)}>{t('account.forgot')}</button>

        {process.env.NODE_ENV === 'development' && (
          <p className="login-hint">{t('login.demo')}</p>
        )}
        </>
        )}
      </div>
    </div>
  );
}

export default Login;
