import React, { useState } from 'react';
import { useI18n } from '../i18n';
import LanguageSwitcher from './LanguageSwitcher';

function Login({ onLogin, error, onClearError }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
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

        {process.env.NODE_ENV === 'development' && (
          <p className="login-hint">{t('login.demo')}</p>
        )}
      </div>
    </div>
  );
}

export default Login;
