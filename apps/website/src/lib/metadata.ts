import type { Metadata } from 'next';
import { siteEntryPath, sitePath, type SiteLocale, type SitePage } from './locale';
import { homeCopy } from './home-copy';
import { waterTowerScore, workPage, yue2Song } from './works';

export const siteOrigin = 'https://www.open-music.art';
export const homeViewport = { themeColor: '#241c22' };
export const worksViewport = { themeColor: '#1a1719' };
export const creditsViewport = { themeColor: '#f6f3e9' };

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

const shareImageAlt = {
  'zh-CN': {
    home: '晨曦中的山路旁印着 OpenMusic 标志和「写一段谱，做一首歌。」',
    works: '「作品选集」旁交叠着两张封面，一张是雨夜的车窗，另一张是暮色中的水塔。',
    [workPage(yue2Song.slug)]: `雨滴挂在映着霓虹的车窗上，左侧印有曲名「${yue2Song.notes['zh-CN'].title}」。`,
    [workPage(waterTowerScore.slug)]: `黄昏的水塔立在列车灯光后方，左侧印有曲名「${waterTowerScore.notes['zh-CN'].title}」。`,
  },
  en: {
    home: 'A winding road at sunrise with the OpenMusic logo and the words “Write a score. Make a song.”',
    works: 'The words “Music collection” beside covers showing a rain-streaked train window and a water tower at dusk.',
    [workPage(yue2Song.slug)]: `Neon lights through a rain-streaked train window beside the title “${yue2Song.notes.en.title}”.`,
    [workPage(waterTowerScore.slug)]: `A water tower above the lights of a passing train at dusk beside the title “${waterTowerScore.notes.en.title}”.`,
  },
} satisfies Record<SiteLocale, Record<Exclude<SitePage, 'credits'>, string>>;

export function pageMetadata(locale: SiteLocale, page: SitePage = 'home', copy = homeMetadata[locale]): Metadata {
  const path = sitePath(locale, page);
  const image = page === 'credits'
    ? { url: '/art/daybreak-drive.webp', width: 880, height: 880, type: 'image/webp', alt: copy.title }
    : { url: `/share/${page.replace('works/', '')}-${locale === 'en' ? 'en' : 'zh'}.jpg`, width: 1200, height: 630, type: 'image/jpeg', alt: shareImageAlt[locale][page] };
  const socialTitle = page === 'home' ? `OpenMusic — ${homeCopy[locale].title.join(locale === 'en' ? ' ' : '')}` : copy.title;
  return {
    ...copy,
    applicationName: 'OpenMusic',
    metadataBase: new URL(siteOrigin),
    alternates: {
      canonical: path,
      languages: {
        'zh-CN': sitePath('zh-CN', page),
        en: sitePath('en', page),
        'x-default': siteEntryPath(page),
      },
    },
    openGraph: {
      ...copy,
      title: socialTitle,
      locale: locale === 'en' ? 'en_US' : 'zh_CN',
      alternateLocale: locale === 'en' ? 'zh_CN' : 'en_US',
      type: 'website',
      url: path,
      siteName: 'OpenMusic',
      images: [image],
    },
    twitter: {
      ...copy,
      title: socialTitle,
      card: 'summary_large_image',
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}
