import type { NextRequest } from 'next/server';
import { redirectToSiteLocale } from '../../lib/locale-redirect';

export function GET(request: NextRequest) {
  return redirectToSiteLocale(request, 'credits');
}
