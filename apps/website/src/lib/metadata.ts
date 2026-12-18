import type { Metadata } from 'next';
import { siteEntryPath, sitePath, type SiteLocale, type SitePage } from './locale';
import { homeCopy } from './home-copy';
import { waterTowerScore, workPage, yue2Song } from './works';

export const siteOrigin = 'https://www.open-music.art';
export const homeViewport = { themeColor: '#fcfcf8' };
export const worksViewport = { themeColor: '#101e22' };
export const creditsViewport = { themeColor: '#ffffff' };

const homeMetadata = {
  'zh-CN': {
    title: 'OpenMusic — 用 AI 练琴、写歌的开源本地音乐工作台',
    description: '让本地或云端大语言模型按乐器和难度生成练习曲，或把灵感写成多轨曲谱。用自备的 YuE2-Turbo 音乐模型服务给歌词配唱。导入本地 Guitar Pro 曲谱，分轨试听、变速和循环跟练。',
  },
  en: {
    title: 'OpenMusic — Open-source music workspace for practice and songwriting',
    description: 'Write custom exercises and multitrack scores with a local or cloud LLM. Set lyrics to music with your YuE2-Turbo service. Import Guitar Pro scores to solo, slow down and loop parts.',
  },
} satisfies Record<SiteLocale, { title: string; description: string }>;

const shareImageAlt = {
  'zh-CN': {
    home: `OpenMusic「${homeCopy['zh-CN'].title.join('')}」右侧是一台带有银色唱臂的黑胶唱机。`,
    works: '「作品选集」旁交叠着两张封面，一张是雨夜的车窗，另一张是暮色中的水塔。',
    [workPage(yue2Song.slug)]: `雨滴挂在映着霓虹的车窗上，左侧印有曲名「${yue2Song.notes['zh-CN'].title}」。`,
    [workPage(waterTowerScore.slug)]: `黄昏的水塔立在列车灯光后方，左侧印有曲名「${waterTowerScore.notes['zh-CN'].title}」。`,
  },
  en: {
    home: `OpenMusic, “${homeCopy.en.title.join(' ')}” and a turntable with a silver tonearm and a green Daybreak label.`,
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
