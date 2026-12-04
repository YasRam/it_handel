import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en from './en';
import ar from './ar';
import errors from './errors';

export const LANGUAGES = { en: { label: 'English', dir: 'ltr' }, ar: { label: 'العربية', dir: 'rtl' } };
export const dictionaries = { en, ar };
const STORAGE_KEY = 'lang';

function readStoredLang() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return LANGUAGES[v] ? v : 'en';
  } catch {
    return 'en';
  }
}

/** Builds t(key, vars) for a language. Falls back to English, then to the key itself. */
export function makeT(lang) {
  const dict = dictionaries[lang] || en;
  return (key, vars) => {
    let s = dict[key] ?? en[key] ?? key;
    if (vars) Object.entries(vars).forEach(([k, v]) => { s = s.split(`{${k}}`).join(String(v)); });
    return s;
  };
}

const I18nContext = createContext({ lang: 'en', dir: 'ltr', t: makeT('en'), setLang: () => {} });

export function I18nProvider({ children, initialLang }) {
  const [lang, setLangState] = useState(() => initialLang || readStoredLang());
  const setLang = useCallback((l) => {
    if (!LANGUAGES[l]) return;
    setLangState(l);
    try { window.localStorage.setItem(STORAGE_KEY, l); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = LANGUAGES[lang].dir;
  }, [lang]);
  const value = useMemo(() => ({ lang, dir: LANGUAGES[lang].dir, t: makeT(lang), setLang }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);

/** Translated name of a device type, e.g. "printer & scanner" -> "طابعة وسكانر". */
export function typeLabel(t, name) {
  const key = `type.${String(name || '').toLowerCase()}`;
  const s = t(key);
  return s === key ? name : s;
}

/** Shows API error messages in the current language when a translation exists. */
export function translateError(t, message) {
  if (!message) return message;
  const lang = t('lang.code');
  return errors[lang]?.[message] || message;
}
