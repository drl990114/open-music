import type { ReactNode } from 'react';
import type { SiteLocale } from '../lib/locale';
import '@fontsource-variable/inter';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/standard-italic.css';
import '../app/globals.css';

export function SiteDocument({ locale, children }: { locale: SiteLocale; children: ReactNode }) {
  return <html lang={locale} data-scroll-behavior="smooth"><body>{children}</body></html>;
}
