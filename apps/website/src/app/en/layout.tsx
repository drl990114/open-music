import type { ReactNode } from 'react';
import { SiteDocument } from '../../components/site-document';

export const viewport = { themeColor: '#151519' };

export default function EnglishLayout({ children }: { children: ReactNode }) {
  return <SiteDocument locale="en">{children}</SiteDocument>;
}
