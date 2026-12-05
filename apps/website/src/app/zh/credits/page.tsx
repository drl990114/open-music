import { CreditsPage, creditsMetadata } from '../../../components/credits-page';
import { LanguageSwitch } from '../../../components/language-switch';
import { pageMetadata } from '../../../lib/metadata';
export { creditsViewport as viewport } from '../../../lib/metadata';

export const metadata = pageMetadata('zh-CN', 'credits', creditsMetadata['zh-CN']);

export default function ChineseCredits() {
  return <CreditsPage locale="zh-CN" languageSwitch={<LanguageSwitch locale="zh-CN" page="credits" />} />;
}
