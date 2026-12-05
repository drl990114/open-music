import { HomePage } from '../../components/home-page';
import { latestInstallers } from '../../lib/installers';
import { siteLinks } from '../../lib/site';
import { pageMetadata } from '../../lib/metadata';

export const revalidate = 300;
export const metadata = pageMetadata('zh-CN');

export default function ChineseHome() {
  return <HomePage locale="zh-CN" release={latestInstallers(siteLinks.download)} />;
}
