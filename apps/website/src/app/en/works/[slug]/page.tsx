import { WorkDetail } from '../../../../components/works-page';
import { workMetadata, workRouteParams, type WorkRouteProps } from '../../../../lib/work-route';
export { worksViewport as viewport } from '../../../../lib/metadata';

export const generateStaticParams = workRouteParams;

export function generateMetadata(props: WorkRouteProps) {
  return workMetadata('en', props);
}

export default async function EnglishWork(props: WorkRouteProps) {
  return <WorkDetail locale="en" slug={(await props.params).slug} />;
}
