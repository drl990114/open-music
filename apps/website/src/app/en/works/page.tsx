import { WorksPage, worksMetadata } from '../../../components/works-page';
import { pageMetadata } from '../../../lib/metadata';
export { worksViewport as viewport } from '../../../lib/metadata';

export const metadata = pageMetadata('en', 'works', worksMetadata['en']);

export default function EnglishWorks() {
  return <WorksPage locale="en" />;
}
