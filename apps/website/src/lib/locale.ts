import type { WorkSlug } from './works';

export type SiteLocale = 'zh-CN' | 'en';
export type SitePage = 'home' | 'credits' | 'works' | `works/${WorkSlug}`;

export const siteLanguageNames = {
  'zh-CN': '简体中文',
  en: 'English',
} satisfies Record<SiteLocale, string>;

export function siteEntryPath(page: SitePage) {
  return page === 'home' ? '/' : `/${page}`;
}

export function sitePath(locale: SiteLocale, page: SitePage) {
  const prefix = locale === 'en' ? '/en' : '/zh';
  return page === 'home' ? prefix : `${prefix}${siteEntryPath(page)}`;
}
