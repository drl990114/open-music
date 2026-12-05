import { WorksPage, worksMetadata } from '../../../components/works-page';
import { pageMetadata } from '../../../lib/metadata';
export { worksViewport as viewport } from '../../../lib/metadata';

export const metadata = pageMetadata('zh-CN', 'works', worksMetadata['zh-CN']);

export default function ChineseWorks() {
  return <WorksPage locale="zh-CN" />;
}
