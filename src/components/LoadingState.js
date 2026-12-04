import React from 'react';
import { useI18n } from '../i18n';

function LoadingState() {
  const { t } = useI18n();
  return (
    <div className="App">
      <div className="todo-container loading-state">
        <div className="loading-spinner" />
        <p className="loading-text">{t('common.loading')}</p>
      </div>
    </div>
  );
}

export default LoadingState;
