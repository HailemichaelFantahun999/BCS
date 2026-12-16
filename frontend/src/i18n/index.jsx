import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import am from './am';
import { setFormatLang } from '../lib/format';

const KEY = 'bcs.lang';
const LangContext = createContext(null);

const initial = () => {
  try { return localStorage.getItem(KEY) === 'am' ? 'am' : 'en'; } catch { return 'en'; }
};

/**
 * Minimal i18n: English text is the key; Amharic comes from ./am.js.
 * t('Hello {name}', { name }) interpolates; missing translations fall back to English.
 */
export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(initial);
  setFormatLang(lang);

  const setLang = useCallback((next) => {
    setLangState(next);
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
    document.documentElement.lang = next;
  }, []);

  const value = useMemo(() => {
    const t = (text, vars) => {
      let out = (lang === 'am' && am[text]) || text;
      if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, v);
      return out;
    };
    /** Localised display name for records with name / name_am. */
    const nameOf = (obj) => (obj ? (lang === 'am' && obj.name_am) || obj.name || obj.code : '');
    return { lang, setLang, t, nameOf };
  }, [lang, setLang]);

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export const useT = () => useContext(LangContext);
