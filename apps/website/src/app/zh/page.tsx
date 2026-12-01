import { HomePage } from '../../components/home-page';
import { pageMetadata } from '../../lib/metadata';

export const metadata = pageMetadata('zh-CN');

export default function ChineseHome() {
  return <HomePage locale="zh-CN" />;
}
