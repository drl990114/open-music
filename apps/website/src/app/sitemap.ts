import type { MetadataRoute } from 'next';
import { sitePath, type SitePage } from '../lib/locale';
import { siteOrigin } from '../lib/metadata';
import { scoreWorks, workPage } from '../lib/works';

export default function sitemap(): MetadataRoute.Sitemap {
  const pages: SitePage[] = ['home', 'works', ...scoreWorks.map(work => workPage(work.slug)), 'credits'];
  return pages.flatMap(page => {
    const languages = { 'zh-CN': siteOrigin + sitePath('zh-CN', page), en: siteOrigin + sitePath('en', page) };
    return Object.values(languages).map(url => ({ url, alternates: { languages } }));
  });
}
