import { NextResponse, type NextRequest } from 'next/server';
import { findScoreWork } from './lib/works';

export function proxy(request: NextRequest) {
  const segment = request.nextUrl.pathname.split('/').at(-1) ?? '';
  let slug: string;
  try { slug = decodeURIComponent(segment); } catch { return new NextResponse(null, { status: 400 }); }
  // Render the localized recovery page in the initial HTML, including its HTTP status.
  return NextResponse.next({ status: findScoreWork(slug) ? 200 : 404 });
}

export const config = { matcher: ['/zh/works/:slug', '/en/works/:slug'] };
