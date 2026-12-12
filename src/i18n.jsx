import { useEffect, useCallback, useState } from "react";
import { supportedLocales, translate } from "./locales/translate.mjs";
export function useI18n() {
  const [locale, updateLocale] = useState(() => {
    try {
      const saved = localStorage.getItem("sceneloom.locale");
      return supportedLocales.includes(saved) ? saved : "zh-CN";
    } catch {
      return "zh-CN";
    }
  });
  useEffect(() => {
    const sync = event => {
      const value = event.type === 'storage' ? (event.key === 'sceneloom.locale' ? event.newValue : null) : event.detail;
      if (supportedLocales.includes(value)) updateLocale(value);
    };
    window.addEventListener('sceneloom-locale-change', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('sceneloom-locale-change', sync); window.removeEventListener('storage', sync); };
  }, []);
  const setLocale = useCallback(value => {
    if (!supportedLocales.includes(value)) return;
    updateLocale(value);
    window.dispatchEvent(new CustomEvent('sceneloom-locale-change', { detail: value }));
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = __APP_BRANDING__.title;
    try {
      localStorage.setItem("sceneloom.locale", locale);
    } catch {
      /* preferences are optional when storage is unavailable */
    }
  }, [locale]);
  const t = useCallback(
    (key, params) => translate(locale, key, params),
    [locale],
  );
  const format = useCallback(
    (n) => new Intl.NumberFormat(locale).format(n || 0),
    [locale],
  );
  return { locale, setLocale, t, format };
}
