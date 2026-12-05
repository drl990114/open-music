import { WorkDetail } from '../../../../components/works-page';
import { workMetadata, workRouteParams, type WorkRouteProps } from '../../../../lib/work-route';
export { worksViewport as viewport } from '../../../../lib/metadata';

export const generateStaticParams = workRouteParams;

export function generateMetadata(props: WorkRouteProps) {
  return workMetadata('zh-CN', props);
}

export default async function ChineseWork(props: WorkRouteProps) {
  return <WorkDetail locale="zh-CN" slug={(await props.params).slug} />;
}
