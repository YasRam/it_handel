import React from 'react';
import { LANGUAGES, useI18n } from '../i18n';

/** Toggles the UI language; the choice is remembered in this browser. */
function LanguageSwitcher() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="lang-switch" role="group" aria-label={t('lang.switch')}>
      {Object.entries(LANGUAGES).map(([code, { label }]) => (
        <button
          key={code}
          type="button"
          lang={code}
          className={lang === code ? 'active' : ''}
          aria-pressed={lang === code}
          onClick={() => setLang(code)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export default LanguageSwitcher;
