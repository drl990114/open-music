import { HomePage } from '../../components/home-page';
import { latestInstallers } from '../../lib/installers';
import { siteLinks } from '../../lib/site';
import { pageMetadata } from '../../lib/metadata';

export const revalidate = 300;
export const metadata = pageMetadata('en');

export default function EnglishHome() {
  return <HomePage locale="en" release={latestInstallers(siteLinks.download)} />;
}
