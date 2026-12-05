import type { ReactNode } from 'react';
import { SiteDocument } from '../../components/site-document';

export { homeViewport as viewport } from '../../lib/metadata';

export default function ChineseLayout({ children }: { children: ReactNode }) {
  return <SiteDocument locale="zh-CN">{children}</SiteDocument>;
}
