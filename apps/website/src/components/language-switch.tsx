'use client';

import { useRef, type MouseEvent } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { siteEntryPath, siteLanguageNames, type SiteLocale, type SitePage } from '../lib/locale';
import { FloatingDetails } from './floating-details';

const locales = ['zh-CN', 'en'] as const;

function readingFragment(page: SitePage) {
  const fragment = window.location.hash;
  const reading = page === 'home' ? document.querySelector<HTMLElement>('main > section[data-home-current-chapter]') : null;
  const target = fragment ? document.getElementById(fragment.slice(1)) : null;
  return reading?.id && !reading.contains(target) ? `#${reading.id}` : fragment;
}

export function LanguageSwitch({ locale, page }: { locale: SiteLocale; page: SitePage }) {
  const label = locale === 'en' ? 'Website language' : '网站语言';
  const chapterAtOpen = useRef<string | null>(null);

  function keepLocation(event: MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget;
    const params = new URLSearchParams(window.location.search);
    params.set('lang', link.hreflang);
    const destination = chapterAtOpen.current ?? readingFragment(page);
    link.href = `${link.pathname}?${params}${destination}`;
  }

  return (
    <FloatingDetails
      className="site-language"
      onKeyDown={event => {
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target === event.currentTarget.querySelector('summary')) {
          event.preventDefault();
          event.currentTarget.open = true;
          event.currentTarget.querySelector('a')?.focus({ preventScroll: true });
        }
      }}
    >
      <summary className="site-language-trigger"
        onPointerDown={() => { chapterAtOpen.current = readingFragment(page); }}
        onKeyDown={event => {
          if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) chapterAtOpen.current = readingFragment(page);
        }}>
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
    </FloatingDetails>
  );
}
