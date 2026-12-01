import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowUpRight, Music2, Palette, Type } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { demo } from '../lib/demo';
import { sitePath, type SiteLocale } from '../lib/locale';
import styles from './credits-page.module.css';

export const creditsMetadata = {
  'zh-CN': {
    title: '资源说明 — OpenMusic',
    description: 'OpenMusic 官网示范曲的采样来源与授权，以及封面、字体和图标的出处。',
  },
  en: {
    title: 'Credits — OpenMusic',
    description: 'Sample credits and licenses for the OpenMusic demo, plus the sources of the artwork, fonts, and icons.',
  },
} satisfies Record<SiteLocale, Metadata>;

const demoTitleEn = demo.title.split(' / ')[1] ?? demo.title;

const resources = [
  { label: 'Inter', href: 'https://fontsource.org/fonts/inter' },
  { label: 'Newsreader', href: 'https://fontsource.org/fonts/newsreader' },
  { label: 'Noto Serif SC', href: '/fonts/noto-serif-sc-OFL.txt' },
  { label: 'Lucide', href: 'https://lucide.dev/' },
  { label: 'Radix', href: 'https://www.radix-ui.com/primitives' },
] as const;

const copy = {
  'zh-CN': {
    skip: '跳到主要内容',
    home: 'OpenMusic 首页',
    headline: '资源说明',
    intro: '示范曲的采样来源与授权，以及封面、字体和图标的出处。',
    music: {
      heading: '音乐与曲谱',
      description: `《${demo.title}》是 OpenMusic 桌面端内置的原创摇滚器乐曲。官网试听和可下载的 Guitar Pro 文件均由同一份曲谱导出。`,
      soundfont: '试听使用桌面默认的实录音源。拨片贝斯、节奏吉他和鼓组用到了实录采样，主音吉他和风琴使用 MuseScore General HQ 的基础音色。',
      attribution: 'Lars Muldjord 录制了 MuldjordKit 鼓组，Roberto 为 FreePats 改编了立体声版本。鼓组采样按 CC BY 4.0 授权，用于试听时映射为通用 MIDI 鼓组，并与其他声部混音。Andrea Biasior 的 Bass Guitar YR 拨片贝斯和 FreePats 的 FSBS 失真电吉他采样均按 CC0 提供。',
      drums: '鼓组采样来源',
      credits: '完整音源署名',
      license: '采样来源与许可（英文）',
      facts: '示范曲信息',
      measures: '小节',
      tracks: '条音轨',
      download: '下载 Guitar Pro 曲谱',
      listen: '回到示范曲',
    },
    visual: {
      heading: '标志与封面',
      description: `OpenMusic 的标志名为 Legato。首页唱片封套上的四弦电贝斯图像、黑胶插图和《${demo.titleZh}》的原始封面均由 ImageGen 生成。`,
      brand: 'Legato 标志',
      sleeve: '首页唱片封套',
    },
    type: {
      heading: '字体、图标与组件',
      details: ['界面字体', '英文衬线标题字体', '中文标题字体授权', '界面图标', '基础界面组件'],
    },
  },
  en: {
    skip: 'Skip to main content',
    home: 'OpenMusic homepage',
    headline: 'Credits',
    intro: 'Sample sources and licenses for the demo, plus credits for the artwork, fonts, and icons.',
    music: {
      heading: 'Music and score',
      description: `“${demoTitleEn}” is an original rock instrumental included in the OpenMusic desktop app. The audio preview and Guitar Pro file both come from that score.`,
      soundfont: 'The preview uses the desktop app’s default soundfont. The picked bass, rhythm guitar, and drums include recorded instrument samples. The lead guitar and organ use MuseScore General HQ presets.',
      attribution: 'Lars Muldjord recorded the MuldjordKit, and Roberto produced the stereo adaptation for FreePats. The drum samples are available under CC BY 4.0. This preview uses them in a General MIDI drum kit mixed with the other parts. Andrea Biasior’s picked Bass Guitar YR and the FreePats FSBS Distorted Electric Guitar samples are available under CC0.',
      drums: 'Drum samples',
      credits: 'Full audio credits',
      license: 'Sample sources and licenses',
      facts: 'Demo track details',
      measures: 'bars',
      tracks: 'tracks',
      download: 'Download Guitar Pro score',
      listen: 'Back to the demo',
    },
    visual: {
      heading: 'Logo and artwork',
      description: `Legato is the OpenMusic logo. The four-string electric bass artwork on the homepage sleeve, the vinyl illustration, and the original cover for “${demoTitleEn}” were generated with ImageGen.`,
      brand: 'Legato logo',
      sleeve: 'Homepage record sleeve',
    },
    type: {
      heading: 'Fonts, icons, and components',
      details: ['Interface font', 'English serif display font', 'Chinese display font license', 'Interface icons', 'UI primitives'],
    },
  },
} as const;

export function CreditsPage({ locale, languageSwitch }: { locale: SiteLocale; languageSwitch?: ReactNode }) {
  const strings = copy[locale];
  const homePath = sitePath(locale, 'home');

  return (
    <div className={styles.page}>
      <a className="skip-link" href="#main">{strings.skip}</a>
      <header className={styles.header}>
        <Link href={homePath} className="brand" aria-label={strings.home}>
          <Image src="/openmusic.svg" alt="" width={38} height={38} />
          <span>OpenMusic</span>
        </Link>
        {languageSwitch}
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.intro}>
          <h1>{strings.headline}</h1>
          <p>{strings.intro}</p>
        </div>

        <div className={styles.sections}>
          <section className={styles.section} aria-labelledby="music-resources">
            <div className={styles.sectionLabel}>
              <Music2 size={20} strokeWidth={1.5} aria-hidden="true" />
              <h2 id="music-resources">{strings.music.heading}</h2>
            </div>
            <div className={styles.sectionBody}>
              <p>{strings.music.description}</p>
              <p>{strings.music.soundfont}</p>
              <p>{strings.music.attribution}</p>
              <div className={styles.resources}>
                <a href="https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html" target="_blank" rel="noreferrer">
                  <span>FreePats MuldjordKit<small>{strings.music.drums}</small></span><ArrowUpRight size={16} aria-hidden="true" />
                </a>
                <a href="/audio/daybreak-drive-credits.txt" hrefLang="en">
                  <span>{strings.music.credits}<small>{strings.music.license}</small></span><ArrowUpRight size={16} aria-hidden="true" />
                </a>
              </div>
              <div className={styles.musicFacts} role="group" aria-label={strings.music.facts}>
                <span><strong>{demo.measures}</strong> {strings.music.measures}</span>
                <span><strong>{demo.tracks}</strong> {strings.music.tracks}</span>
                <span><strong>{demo.tempo}</strong> BPM</span>
              </div>
              <div className={styles.actions}>
                <Button asChild variant="default" className={styles.download}>
                  <a href={demo.scoreUrl} download><ArrowDownToLine size={16} aria-hidden="true" /> {strings.music.download}</a>
                </Button>
                <Link href={`${homePath}#listen`} className={styles.inlineLink}>
                  {strings.music.listen} <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>

          <section className={styles.section} aria-labelledby="visual-resources">
            <div className={styles.sectionLabel}>
              <Palette size={20} strokeWidth={1.5} aria-hidden="true" />
              <h2 id="visual-resources">{strings.visual.heading}</h2>
            </div>
            <div className={styles.sectionBody}>
              <p>{strings.visual.description}</p>
              <div className={styles.artwork}>
                <figure>
                  <Image src="/openmusic.svg" alt="" width={56} height={56} />
                  <figcaption>{strings.visual.brand}</figcaption>
                </figure>
                <figure>
                  <Image src={demo.sleeveUrl} alt="" width={56} height={56} sizes="56px" />
                  <figcaption>{strings.visual.sleeve}</figcaption>
                </figure>
                <figure>
                  <Image src={demo.coverUrl} alt="" width={56} height={56} sizes="56px" />
                  <figcaption>{locale === 'en' ? 'Original demo cover' : '示范曲原始封面'}</figcaption>
                </figure>
              </div>
            </div>
          </section>

          <section className={styles.section} aria-labelledby="open-source-resources">
            <div className={styles.sectionLabel}>
              <Type size={20} strokeWidth={1.5} aria-hidden="true" />
              <h2 id="open-source-resources">{strings.type.heading}</h2>
            </div>
            <div className={styles.sectionBody}>
              <div className={styles.resources}>
                {resources.map(({ label, href }, index) => (
                  <a href={href} key={label} target="_blank" rel="noreferrer">
                    <span>{label}<small>{strings.type.details[index]}</small></span><ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>
      <footer className={styles.footer}>© 2026 OpenMusic</footer>
    </div>
  );
}
