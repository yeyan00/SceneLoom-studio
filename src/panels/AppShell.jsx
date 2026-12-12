import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n.jsx';
import { finishStartup, startupPhase } from '../startup.js';

export function AppShell({ children }) {
  const { t, locale, setLocale } = useI18n();
  const card = useRef(null);
  const [visible, setShow] = useState(false);
  useEffect(() => {
    startupPhase('workspace');
    const ready = finishStartup();
    const open = () => setShow(true);
    window.addEventListener('sceneloom-about', open);
    return () => { ready(); window.removeEventListener('sceneloom-about', open); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    const previous = document.activeElement;
    card.current?.focus();
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); setShow(false); }
      if (event.key === 'Tab') {
        const controls = [...card.current.querySelectorAll('button:not(:disabled),select:not(:disabled),textarea,input:not([hidden]):not(:disabled)')];
        const first = controls[0], last = controls.at(-1);
        if (!controls.length) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === card.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === card.current)) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [visible]);
  return <>
    <div className="app-workspace" inert={visible || undefined}>{children}</div>
    {visible && <div className="about-screen" role="dialog" aria-modal="true" aria-label={t('关于')}>
      <section className="about-card" ref={card} tabIndex={-1}>
        <div className="about-heading"><span className="about-brand"><img src="/logo.png" width="36" height="36" alt="" />{__APP_BRANDING__.title}</span><select aria-label={t('语言')} value={locale} onChange={e => setLocale(e.target.value)}><option value="zh-CN">中文</option><option value="en">English</option></select></div>
        <h1>{t('关于')}</h1>
        <dl className="about-details">
          <dt>{t('软件版本')}</dt><dd data-testid="app-version">{__APP_VERSION__}</dd>
        </dl>
        <div className="about-actions"><button onClick={() => setShow(false)}>{t('关闭')}</button></div>
      </section>
    </div>}
  </>;
}
