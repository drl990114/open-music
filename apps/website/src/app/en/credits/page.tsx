import { CreditsPage, creditsMetadata } from '../../../components/credits-page';
import { LanguageSwitch } from '../../../components/language-switch';
import { pageMetadata } from '../../../lib/metadata';
export { creditsViewport as viewport } from '../../../lib/metadata';

export const metadata = pageMetadata('en', 'credits', creditsMetadata.en);

export default function EnglishCredits() {
  return <CreditsPage locale="en" languageSwitch={<LanguageSwitch locale="en" page="credits" />} />;
}
