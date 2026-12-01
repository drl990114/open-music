import type { Metadata } from 'next';
import { siteEntryPath, sitePath, type SiteLocale, type SitePage } from './locale';

const homeMetadata = {
  'zh-CN': {
    title: 'OpenMusic — 用 LLM 写曲谱，用 YuE2-Turbo 写歌',
    description: '用本地或云端大语言模型（LLM）创作可编辑的多轨曲谱，选中小节继续修改。连接自备的 YuE2-Turbo 音乐模型服务，将歌词和风格做成带人声的歌曲，保存为 FLAC。',
  },
  en: {
    title: 'OpenMusic — LLM scores and YuE2-Turbo songs',
    description: 'Write editable multitrack scores and revise selected bars with a local or cloud LLM. Connect your own YuE2-Turbo service to turn lyrics and a style into songs with vocals.',
  },
} satisfies Record<SiteLocale, { title: string; description: string }>;

export function pageMetadata(locale: SiteLocale, page: SitePage = 'home', copy = homeMetadata[locale]): Metadata {
  return {
    ...copy,
    applicationName: 'OpenMusic',
    metadataBase: new URL('https://www.open-music.art/'),
    alternates: {
      canonical: sitePath(locale, page),
      languages: {
        'zh-CN': sitePath('zh-CN', page),
        en: sitePath('en', page),
        'x-default': siteEntryPath(page),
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
