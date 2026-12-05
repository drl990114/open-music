import Negotiator from 'negotiator';
import { NextResponse, type NextRequest } from 'next/server';
import { sitePath, type SiteLocale, type SitePage } from './locale';

const preferenceCookie = 'openmusic-locale';

function supportedLocale(value: string | null | undefined): SiteLocale | undefined {
  return value === 'zh-CN' || value === 'en' ? value : undefined;
}

function browserLocale(acceptLanguage: string | null): SiteLocale {
  const negotiator = new Negotiator({ headers: { 'accept-language': acceptLanguage ?? undefined } });
  for (const range of negotiator.languages()) {
    // For a wildcard, let the negotiator honor explicit exclusions such as zh;q=0.
    const tag = range === '*' ? negotiator.language(['zh', 'en']) : range;
    if (!tag) continue;
    try {
      const { language } = new Intl.Locale(tag);
      if (language === 'zh') return 'zh-CN';
      if (language === 'en') return 'en';
    } catch {
      // Ignore a malformed range and try the visitor's next preference.
    }
  }
  return 'zh-CN';
}

export function redirectToSiteLocale(request: NextRequest, page: SitePage, slug?: string) {
  const destination = request.nextUrl.clone();
  const selection = supportedLocale(destination.searchParams.get('lang'));
  const locale = selection ?? supportedLocale(request.cookies.get(preferenceCookie)?.value)
    ?? browserLocale(request.headers.get('accept-language'));
  destination.pathname = sitePath(locale, page) + (slug ? '/' + encodeURIComponent(slug) : '');
  destination.searchParams.delete('lang');

  // Keep the browser on the host where its language preference was saved.
  const response = new NextResponse(null, {
    status: 307,
    headers: {
      Location: destination.pathname + destination.search,
      'Cache-Control': 'private, no-store',
      Vary: 'Accept-Language, Cookie',
    },
  });
  if (selection) {
    response.cookies.set(preferenceCookie, selection, {
      path: '/', maxAge: 365 * 24 * 60 * 60, httpOnly: true, sameSite: 'lax', secure: destination.protocol === 'https:',
    });
  }
  return response;
}
