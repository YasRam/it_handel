import React from 'react';
import { useI18n, translateError } from '../i18n';

function ErrorAlert({ message }) {
  const { t } = useI18n();
  if (!message) return null;
  const isNetworkError = /^(Failed to fetch|Network request failed|Connection refused|Server returned HTML)/i.test(message)
    || /net::err_|connection refused/i.test(message);
  const hint = isNetworkError ? ` — ${t('error.serverHint')}` : '';

  return (
    <p className="error-message" role="alert">
      {translateError(t, message)}{hint}
    </p>
  );
}

export default ErrorAlert;
