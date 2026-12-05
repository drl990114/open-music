import type { ReactNode } from 'react';
import { SiteDocument } from '../../components/site-document';

export { homeViewport as viewport } from '../../lib/metadata';

export default function EnglishLayout({ children }: { children: ReactNode }) {
  return <SiteDocument locale="en">{children}</SiteDocument>;
}
