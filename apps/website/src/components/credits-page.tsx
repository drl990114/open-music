import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowUp, ArrowUpRight } from 'lucide-react';
import { Button } from '@openmusic/ui';
import { demo } from '../lib/demo';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { exampleTitles, songModel, waterTowerScore, workPage, yue2Song } from '../lib/works';
import styles from './credits-page.module.css';

export const creditsMetadata = {
  'zh-CN': { title: '资源说明 — OpenMusic', description: 'OpenMusic 官网示范曲的采样来源与授权，以及封面、字体和图标的出处。' },
  en: { title: 'Credits — OpenMusic', description: 'Sample credits and licenses for the OpenMusic demo, plus the sources of its artwork, fonts, and icons.' },
} satisfies Record<SiteLocale, Metadata>;

const samples = [
  { name: 'MuldjordKit', source: 'https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html', license: 'CC BY 4.0', terms: 'https://creativecommons.org/licenses/by/4.0/',
    'zh-CN': '鼓组。Lars Muldjord 录制，Roberto 为 FreePats 改编立体声版本，映射为通用 MIDI 鼓组后与其他声部混音。',
    en: 'Drums. Recorded by Lars Muldjord and adapted to stereo by Roberto for FreePats. Mapped to General MIDI and mixed with the other parts.' },
  { name: 'Bass Guitar YR', source: 'https://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html', license: 'CC0 1.0', terms: 'https://creativecommons.org/publicdomain/zero/1.0/',
    'zh-CN': '拨片贝斯。Andrea Biasior 使用 Yamaha RBX 录制，FreePats 分发。', en: 'Picked bass. Recorded on a Yamaha RBX by Andrea Biasior and distributed by FreePats.' },
  { name: 'FSBS Electric Guitar Distorted', source: 'https://freepats.zenvoid.org/ElectricGuitar/distorted-electric-guitar.html', license: 'CC0 1.0', terms: 'https://creativecommons.org/publicdomain/zero/1.0/',
    'zh-CN': '主音吉他和节奏吉他。Fender 电吉他经放大器与效果器处理，由 FreePats 分发。', en: 'Lead and rhythm guitars. Fender electric guitar processed through an amp and effects, distributed by FreePats.' },
  { name: 'FSBS Clean Guitar', source: 'https://freepats.zenvoid.org/ElectricGuitar/clean-electric-guitar.html', license: 'CC0 1.0', terms: 'https://creativecommons.org/publicdomain/zero/1.0/',
    'zh-CN': '清音吉他的分解和弦与桥段和声使用 FreePats 的电吉他采样。', en: 'FreePats clean electric guitar samples for the arpeggios and bridge chords.' },
  { name: 'MuseScore General HQ', source: '/audio/daybreak-drive-credits.txt', license: 'MIT / PD / CC0', terms: '/audio/daybreak-drive-credits.txt',
    'zh-CN': '桌面端默认音色库的备用音源。完整署名列出了各采样的作者及许可证。', en: 'Fallback samples in the desktop soundfont. The full notice lists the contributors and licenses of its samples.' },
] as const;

const resources = [
  { name: 'Inter', href: 'https://fontsource.org/fonts/inter', license: 'OFL 1.1', 'zh-CN': '界面字体', en: 'Interface type' },
  { name: 'Newsreader', href: 'https://fontsource.org/fonts/newsreader', license: 'OFL 1.1', 'zh-CN': '英文衬线标题', en: 'English display type' },
  { name: 'Noto Serif SC', href: '/fonts/noto-serif-sc-OFL.txt', license: 'OFL 1.1', 'zh-CN': '中文衬线标题', en: 'Chinese display type' },
  { name: 'Lucide', href: 'https://lucide.dev/license', license: 'ISC / MIT', 'zh-CN': '界面图标', en: 'Interface icons' },
  { name: 'alphaTab', href: 'https://alphatab.net/', license: 'MPL-2.0', 'zh-CN': '曲谱排版与 Guitar Pro 读写', en: 'Score engraving and Guitar Pro I/O' },
  { name: 'Bravura', href: 'https://github.com/steinbergmedia/bravura', license: 'OFL 1.1', 'zh-CN': '谱例中的乐谱字形', en: 'Music glyphs in the score excerpts' },
  { name: 'Radix', href: 'https://www.radix-ui.com/primitives', license: 'MIT', 'zh-CN': '基础界面组件', en: 'UI primitives' },
] as const;
const contents = ['music-resources', 'sample-resources', 'visual-resources', 'open-source-resources'] as const;
const yue2Checkpoint = 'https://huggingface.co/audio-cpp/Yue2-3B-GGUF/tree/cca74d8980c00f30ab8d52248a367c01ad633ec2';
const copy = {
  'zh-CN': {
    skip: '跳到主要内容', home: '返回 OpenMusic 首页', title: '资源说明', intro: '音乐、采样和视觉素材的来源与许可。',
    nav: '本页目录', top: '返回页首', sections: ['音乐与曲谱', '采样与许可', '标志与封面', '字体、图标与组件'],
    track: demo.titles['zh-CN'], about: `桌面版内置曲目。本版由 ${demo.arrangementModel} 作曲与编曲。试听与 Guitar Pro 文件来自同一份曲谱。`,
    comparison: `《${exampleTitles.workflow['zh-CN']}》改谱对比`, comparisonCredit: '原版和候选由 OpenMusic 导出。两版共用 FreePats FSBS Clean 电吉他与 Andrea Biasior 录制的 Finger Bass YR 贝斯采样。',
    generatedSong: `《${yue2Song.notes['zh-CN'].title}》的人声与伴奏由本地 ${songModel}（Q8_0）生成。可下载同一候选的 ABC 曲谱。`,
    checkpoint: '查看 YuE2 权重与许可', generatedListen: '试听生成歌曲',
    facts: '曲目信息', measures: '小节', tracks: '条音轨', tempo: '速度', download: '下载 Guitar Pro 曲谱', listen: '试听示范曲',
    samples: '试听使用桌面端默认音源。', attribution: '完整署名（英文）',
    art: `Legato 是 OpenMusic 的标志。《${demo.titles['zh-CN']}》的晨曦山路、贝斯手封面与黑胶唱片图均由 ImageGen 生成。`,
    collectionNote: `《${waterTowerScore.notes['zh-CN'].title}》的曲谱由 ${waterTowerScore.model} 创作，整曲与分轨从同一份 Guitar Pro 曲谱用 OpenMusic 桌面端的实录音色库渲染。`,
    practice: '八小节练习曲', practiceNote: '吉他练习使用 FreePats 的 FSBS Clean Guitar，贝斯使用 Andrea Biasior 录制的 Finger Bass YR。钢琴来自 Zenph Studios 录制、Roberto 编制的 Yamaha Disklavier 采样。',
    returnCollection: '回到作品选集', returnPractice: '回到练习曲', collectionArt: '作品选集的雨夜车窗与水塔封面由 ImageGen 生成。',
    comparisonTerms: '吉他与贝斯采样许可 · CC0 1.0',
    captions: ['Legato 标志', '《破晓》贝斯手封面', '示范曲原始封面'],
  },
  en: {
    skip: 'Skip to main content', home: 'Back to OpenMusic', title: 'Credits', intro: 'Sources and licenses for music, samples and artwork.',
    nav: 'On this page', top: 'Back to top', sections: ['Music and score', 'Samples and licenses', 'Logo and artwork', 'Fonts, icons, and components'],
    track: demo.titles.en, about: `OpenMusic’s built-in rock instrumental was composed and arranged with ${demo.arrangementModel}. The preview and Guitar Pro file share the same score.`,
    comparison: `${exampleTitles.workflow.en} score comparison`, comparisonCredit: 'Both takes were exported with OpenMusic using FreePats FSBS Clean Guitar and Finger Bass YR, recorded by Andrea Biasior on bass.',
    generatedSong: `A local ${songModel} (Q8_0) generated the vocals and accompaniment for ${yue2Song.notes.en.title}. The ABC score comes from the same take.`,
    checkpoint: 'YuE2 weights and license', generatedListen: 'Listen to the generated song',
    facts: 'Track details', measures: 'Bars', tracks: 'Tracks', tempo: 'Tempo', download: 'Download Guitar Pro score', listen: 'Listen to the demo',
    samples: 'The preview uses the desktop app’s default soundfont.', attribution: 'Full audio credits',
    art: `Legato is the OpenMusic logo. The dawn road, bassist cover and vinyl artwork for ${demo.titles.en} were generated with ImageGen.`,
    collectionNote: `The score for ${waterTowerScore.notes.en.title} was composed with ${waterTowerScore.model}. OpenMusic rendered the full track and isolated parts from the same Guitar Pro score using its desktop sound bank.`,
    practice: 'Eight-bar studies', practiceNote: 'The guitar study uses FreePats FSBS Clean Guitar. The bass uses Finger Bass YR, recorded by Andrea Biasior. Zenph Studios recorded the Yamaha Disklavier piano samples, which Roberto adapted for FreePats.',
    returnCollection: 'Back to the music collection', returnPractice: 'Back to the studies', collectionArt: 'The rain-streaked train window and water tower covers were created with ImageGen.',
    comparisonTerms: 'Guitar and bass sample terms · CC0 1.0',
    captions: ['Legato logo', 'Bass artwork', 'Original demo cover'],
  },
} as const;

export function CreditsPage({ locale, languageSwitch }: { locale: SiteLocale; languageSwitch?: ReactNode }) {
  const text = copy[locale];
  const home = sitePath(locale, 'home');
  return (
    <div className={styles.page} id="top">
      <a className="skip-link" href="#main">{text.skip}</a>
      <header className={styles.header}>
        <Link href={home} className="brand" aria-label={text.home}><Image src="/openmusic.svg" alt="" width={38} height={38} /><span>OpenMusic</span></Link>
        {languageSwitch}
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.intro}><h1>{text.title}</h1><p>{text.intro}</p></div>
        <nav className={styles.contents} aria-label={text.nav}>
          {contents.map((id, index) => <a key={id} href={`#${id}`}>{text.sections[index]}</a>)}
        </nav>
        <CreditSection id={contents[0]} title={text.sections[0]}>
          <h3 className={styles.trackTitle}>{text.track}</h3>
          <p>{text.about}</p>
          <dl className={styles.facts} aria-label={text.facts}>
            <div><dt>{text.measures}</dt><dd>{demo.measures}</dd></div>
            <div><dt>{text.tracks}</dt><dd>{demo.tracks}</dd></div>
            <div><dt>{text.tempo}</dt><dd>{demo.tempo} <small>BPM</small></dd></div>
          </dl>
          <div className={styles.actions}>
            <Button asChild variant="default" className={styles.download}><a href={demo.scoreUrl} download={`${text.track}.gp`}><ArrowDownToLine size={16} aria-hidden="true" />{text.download}</a></Button>
            <Link href={`${home}#listen`} className={styles.inlineLink}><ArrowLeft size={16} aria-hidden="true" />{text.listen}</Link>
          </div>
          <h3 className={styles.comparisonTitle}>{text.comparison}</h3>
          <p>{text.comparisonCredit}</p>
          <a className={styles.inlineLink} href="https://creativecommons.org/publicdomain/zero/1.0/">{text.comparisonTerms} <ArrowUpRight size={14} aria-hidden="true" /></a>
          <h3 className={styles.comparisonTitle}>{yue2Song.notes[locale].title}</h3>
          <p>{text.generatedSong}</p>
          <div className={styles.actions}>
            <Link className={styles.inlineLink} href={sitePath(locale, workPage(yue2Song.slug))}>{text.generatedListen}<ArrowUpRight size={14} aria-hidden="true" /></Link>
            <a className={styles.inlineLink} href={yue2Checkpoint}>{text.checkpoint}<ArrowUpRight size={14} aria-hidden="true" /></a>
          </div>
        </CreditSection>
        <CreditSection id={contents[1]} title={text.sections[1]}>
          <p>{text.samples}</p>
          <ul className={styles.samples}>
            {samples.map(sample => <li key={sample.name}>
              <div>
                {sample.source === sample.terms ? <h3>{sample.name}</h3> : <h3><a href={sample.source}>{sample.name} <ArrowUpRight size={14} aria-hidden="true" /></a></h3>}
                <p>{sample[locale]}</p>
              </div>
              <a className={styles.license} href={sample.terms} aria-label={`${sample.name} · ${sample.license}`}>{sample.license}</a>
            </li>)}
          </ul>
          <a className={styles.inlineLink} href="/audio/daybreak-drive-credits.txt" hrefLang="en">{text.attribution}<ArrowUpRight size={15} aria-hidden="true" /></a>
          {[
            { id: 'collection-credits', title: homeCopy[locale].collection, note: text.collectionNote, file: '/works/credits.txt', back: sitePath(locale, 'works'), label: text.returnCollection },
            { id: 'practice-credits', title: text.practice, note: text.practiceNote, file: '/practice/credits.txt', back: home + '#practice', label: text.returnPractice },
          ].map(group => <section key={group.id} className={styles.recordingCredit} aria-labelledby={group.id}>
            <h3 id={group.id} tabIndex={-1}>{group.title}</h3>
            <p>{group.note}</p>
            <div className={styles.actions}>
              <a className={styles.inlineLink} href={group.file} hrefLang="en">{text.attribution}<ArrowUpRight size={15} aria-hidden="true" /></a>
              <Link className={styles.inlineLink} href={group.back}><ArrowLeft size={15} aria-hidden="true" />{group.label}</Link>
            </div>
          </section>)}
        </CreditSection>
        <CreditSection id={contents[2]} title={text.sections[2]}>
          <p>{text.art} {text.collectionArt}</p>
          <div className={styles.artwork}>
            {['/openmusic.svg', demo.sleeveUrl, demo.coverUrl].map((src, index) => <figure key={src}>
              <div><Image src={src} alt="" width={172} height={172} sizes="(max-width: 480px) 26vw, 172px" /></div>
              <figcaption>{text.captions[index]}</figcaption>
            </figure>)}
          </div>
        </CreditSection>
        <CreditSection id={contents[3]} title={text.sections[3]}>
          <ul className={styles.resources}>
            {resources.map(resource => <li key={resource.name}><a href={resource.href}>
              <span><strong>{resource.name}</strong><small>{resource[locale]}</small></span>
              <span className={styles.resourceLicense}>{resource.license}<ArrowUpRight size={15} aria-hidden="true" /></span>
            </a></li>)}
          </ul>
        </CreditSection>
      </main>
      <footer className={styles.footer}><Link className={styles.inlineLink} href={home}><ArrowLeft size={15} aria-hidden="true" />{text.home}</Link>
        <small>© 2026 OpenMusic</small>
        <a className={styles.inlineLink} href="#top">{text.top}<ArrowUp size={15} aria-hidden="true" /></a>
      </footer>
    </div>
  );
}

function CreditSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className={styles.section} aria-labelledby={id}>
    <h2 id={id} tabIndex={-1}>{title}</h2><div className={styles.sectionBody}>{children}</div>
  </section>;
}
