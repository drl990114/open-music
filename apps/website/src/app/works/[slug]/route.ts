import type { NextRequest } from 'next/server';
import { redirectToSiteLocale } from '../../../lib/locale-redirect';
import type { WorkRouteProps } from '../../../lib/work-route';

export async function GET(request: NextRequest, props: WorkRouteProps) {
  const { slug } = await props.params;
  // Unknown media filenames stay 404s. An old score link can still offer the collection.
  if (slug.includes('.')) return new Response(null, { status: 404 });
  return redirectToSiteLocale(request, 'works', slug);
}
