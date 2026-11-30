import type { ReactNode } from 'react';
import { SiteDocument } from '../../components/site-document';

export const viewport = { themeColor: '#151519' };

export default function ChineseLayout({ children }: { children: ReactNode }) {
  return <SiteDocument locale="zh-CN">{children}</SiteDocument>;
}
