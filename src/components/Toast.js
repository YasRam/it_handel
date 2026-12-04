import React, { useEffect } from 'react';
import { useI18n } from '../i18n';

function Toast({ message, visible, onDismiss, duration = 5000 }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!visible || !message) return;
    const t = setTimeout(() => onDismiss?.(), duration);
    return () => clearTimeout(t);
  }, [visible, message, duration, onDismiss]);

  if (!visible || !message) return null;

  return (
    <div className="toast" role="alert">
      <span>{message}</span>
      <button type="button" className="toast-dismiss" onClick={onDismiss} aria-label={t('common.dismiss')}>
        ×
      </button>
    </div>
  );
}

export default Toast;
