'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { siteEntryPath, siteLanguageNames, type SiteLocale, type SitePage } from '../lib/locale';

const locales = ['zh-CN', 'en'] as const;

export function LanguageSwitch({ locale, page }: { locale: SiteLocale; page: SitePage }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const label = locale === 'en' ? 'Website language' : '网站语言';

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = disclosure.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);

  function keepLocation(event: MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget;
    const params = new URLSearchParams(window.location.search);
    params.set('lang', link.hreflang);
    link.href = `${link.pathname}?${params}${window.location.hash}`;
  }

  return (
    <details
      className="site-language"
      ref={disclosure}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={event => {
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target === trigger.current) {
          event.preventDefault();
          event.currentTarget.open = true;
          event.currentTarget.querySelector('a')?.focus();
          return;
        }
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        trigger.current?.focus();
      }}
    >
      <summary className="site-language-trigger" ref={trigger}>
        <Languages size={16} aria-hidden="true" />
        <span className="language-name" lang={locale} translate="no">{siteLanguageNames[locale]}</span>
        <span className="language-short" lang={locale} translate="no">{locale === 'en' ? 'EN' : '中文'}</span>
        <span className="sr-only"> · {label}</span>
        <ChevronDown size={13} className="site-language-chevron" aria-hidden="true" />
      </summary>
      <ul className="site-language-options" aria-label={label}>
        {locales.map(target => (
          <li key={target}>
            <a
              className="site-language-option"
              href={`${siteEntryPath(page)}?lang=${target}`}
              hrefLang={target}
              lang={target}
              aria-current={target === locale || undefined}
              translate="no"
              onClick={keepLocation}
              onAuxClick={keepLocation}
              onContextMenu={keepLocation}
            >
              {siteLanguageNames[target]} {target === locale && <Check size={16} aria-hidden="true" />}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
