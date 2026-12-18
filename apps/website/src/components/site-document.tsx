import type { ReactNode } from 'react';
import { ListeningDock } from './listening-dock';
import { ReadingHistory } from './reading-history';
import type { SiteLocale } from '../lib/locale';
import '@fontsource-variable/inter/standard.css';
import '@fontsource-variable/newsreader/standard.css';
import '@fontsource-variable/newsreader/standard-italic.css';
import '../app/globals.css';

export function SiteDocument({ locale, children }: { locale: SiteLocale; children: ReactNode }) {
  return <html lang={locale} data-scroll-behavior="smooth"><body>{children}<ReadingHistory /><ListeningDock locale={locale} /></body></html>;
}
