import type { Metadata } from 'next';
import { sitePath, type SiteLocale, type SitePage } from './locale';

const homeMetadata = {
  'zh-CN': {
    title: 'OpenMusic — 把灵感写成音乐',
    description: '在桌面用本地或云端模型写多轨曲谱、改指定小节。连接自备的 YuE2-Turbo 服务，把歌词做成带人声的歌。',
  },
  en: {
    title: 'OpenMusic — Turn ideas into music',
    description: 'Write multitrack scores and revise selected bars on your desktop with a local or hosted model. Connect your own YuE2-Turbo service to turn lyrics into songs with vocals.',
  },
} satisfies Record<SiteLocale, { title: string; description: string }>;

export function pageMetadata(locale: SiteLocale, page: SitePage = 'home', copy = homeMetadata[locale]): Metadata {
  return {
    ...copy,
    applicationName: 'OpenMusic',
    alternates: {
      canonical: sitePath(locale, page),
      languages: {
        'zh-CN': sitePath('zh-CN', page),
        en: sitePath('en', page),
        'x-default': sitePath('zh-CN', page),
      },
    },
    openGraph: {
      ...copy,
      locale: locale === 'en' ? 'en_US' : 'zh_CN',
      alternateLocale: locale === 'en' ? 'zh_CN' : 'en_US',
      type: 'website',
    },
  };
}
