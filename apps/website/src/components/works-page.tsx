import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { LanguageSwitch } from './language-switch';
import { MissingWork } from './missing-work';
import { WorkPartAudition } from './work-part-audition';
import { WorkScoreExcerpt } from './work-score-excerpt';
import { WorkRecording } from './work-recording';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { findWork, modelCreditLabel, scoreModel, works, workPage, type Work } from '../lib/works';
import styles from './works-page.module.css';

export const worksMetadata = {
  'zh-CN': { title: `${homeCopy['zh-CN'].collection} — OpenMusic`, description: `试听 YuE2 生成的普通话流行歌曲与 ${scoreModel} 创作的多轨器乐。下载歌曲的 ABC 或器乐的 Guitar Pro 曲谱。` },
  en: { title: `${homeCopy.en.collection} — OpenMusic`, description: `Hear a Mandarin pop song generated with YuE2 and a multitrack instrumental composed with ${scoreModel}. Download the corresponding ABC and Guitar Pro scores.` },
};
const copy = {
  'zh-CN': {
    skip: '跳到主要内容', home: '官网首页', tracks: '轨', bars: '小节', download: '下载曲谱',
    credits: '录音与创作来源', back: '回到试听室', open: '单曲页', next: '下一首',
    gpImport: '在 OpenMusic 点「导入曲谱」，选择下载的 .gp 文件。',
    abcImport: '在 OpenMusic 导入下载的 .abc，可查看人声旋律、器乐旋律与和弦。',
  },
  en: {
    skip: 'Skip to main content', home: 'Homepage', tracks: 'tracks', bars: 'bars', download: 'Download score',
    credits: 'Recording and model credits', back: 'Back to the listening room', open: 'Track page', next: 'Next track',
    gpImport: 'In OpenMusic, choose Import score and select the downloaded .gp file.',
    abcImport: 'Import the downloaded .abc file in OpenMusic to see the vocal melody, instrumental melody, and chords.',
  },
};

function WorkArticle({ work, locale, featured, eager }: { work: Work; locale: SiteLocale; featured?: boolean; eager?: boolean }) {
  const notes = work.notes[locale];
  const text = copy[locale];
  const path = `/works/${work.slug}`;
  const isScore = work.kind === 'score';
  const scoreExtension = isScore ? '.gp' : '.abc';
  const scoreFormat = isScore ? 'Guitar Pro' : 'ABC';
  const Heading = featured ? 'h1' : 'h2';
  return (
    <article id={work.slug} className={featured ? `${styles.work} ${styles.featured}` : styles.work} aria-labelledby={`${work.slug}-title`}>
      <div className={styles.label}>
        <span>{notes.genre}</span>
        <span>{modelCreditLabel[locale]} <bdi>{work.model}</bdi></span>
      </div>
      <Heading className={styles.title} id={`${work.slug}-title`}>{notes.title}</Heading>
      <WorkRecording locale={locale} title={notes.title} source={path + '.mp3'} cueSeconds={work.cueSeconds} cue={notes.cue}
        duration={work.duration} artwork={path + '.webp'} cover={<>
          <Image src={path + '.webp'} alt="" width={960} height={960} loading={eager ? 'eager' : 'lazy'}
            sizes="(max-width: 680px) 90vw, (max-width: 1320px) 44vw, 570px" />
          <span className={styles.duration}>{work.duration}</span>
        </>} />
      <div className={styles.notes}>
        <p>{notes.note}</p>
        {isScore && <p className={styles.scoreFacts}>{work.tracks} {text.tracks} · {work.bars} {text.bars}</p>}
      </div>
      <div className={styles.tools}>
        <a className={styles.download} href={path + scoreExtension} download={notes.title + scoreExtension} aria-label={`${text.download} ${scoreFormat} · ${notes.title}`}
          aria-describedby={featured ? `${work.slug}-import` : undefined}>
          <ArrowDownToLine size={17} aria-hidden="true" />{text.download} <small>{scoreFormat}</small>
        </a>
        {!featured && <Link className={styles.permalink} id={work.slug + '-permalink'} href={sitePath(locale, workPage(work.slug))}>
          {text.open} <ArrowUpRight size={14} aria-hidden="true" /><span className="sr-only"> · {notes.title}</span>
        </Link>}
        {featured && <p className={styles.importHint} id={`${work.slug}-import`}>{isScore ? text.gpImport : text.abcImport}</p>}
      </div>
      {isScore && <WorkScoreExcerpt slug={work.slug} locale={locale} open={featured}>
        <WorkPartAudition slug={work.slug} locale={locale} />
      </WorkScoreExcerpt>}
    </article>
  );
}

export function WorkDetail({ locale, slug }: { locale: SiteLocale; slug: string }) {
  const work = findWork(slug);
  return work ? <WorksPage locale={locale} selected={work} /> : <MissingWork locale={locale} />;
}

export function WorksPage({ locale, selected }: { locale: SiteLocale; selected?: Work }) {
  const text = copy[locale];
  const home = sitePath(locale, 'home');
  const list = sitePath(locale, 'works');
  const collection = homeCopy[locale].collection;
  const nextWork = selected && works.find(work => work.slug !== selected.slug);
  return (
    <div className={styles.page}>
      <a href="#main" className="skip-link">{text.skip}</a>
      <header className={styles.header}>
        <Link href={home} className="brand" aria-label={`OpenMusic · ${text.home}`}>
          <Image src="/openmusic.svg" width={34} height={34} alt="" /><span>OpenMusic</span>
        </Link>
        <LanguageSwitch locale={locale} page={selected ? workPage(selected.slug) : 'works'} />
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        {selected ? <>
          <Link href={list + '#' + selected.slug} className={styles.breadcrumb}><ArrowLeft size={16} aria-hidden="true" />{collection}</Link>
          <WorkArticle key={selected.slug} locale={locale} work={selected} featured eager />
          {nextWork && <Link href={sitePath(locale, workPage(nextWork.slug))} className={styles.nextTrack}>
            <Image src={`/works/${nextWork.slug}.webp`} alt="" width={72} height={72} sizes="72px" />
            <span><small>{text.next}</small><strong>{nextWork.notes[locale].title}</strong></span><ArrowRight size={21} aria-hidden="true" />
          </Link>}
        </> : <>
          <div className={styles.intro}><h1>{collection}</h1><p>{worksMetadata[locale].description}</p></div>
          <div className={styles.works}>
            {works.map((work, index) => <WorkArticle locale={locale} work={work} key={work.slug} eager={index === 0} />)}
          </div>
        </>}
      </main>
      <footer className={styles.footer}>
        <Link href={home + '#listen'}><ArrowLeft size={15} aria-hidden="true" />{text.back}</Link>
        <Link href={sitePath(locale, 'credits') + '#collection-credits'}>{text.credits}<ArrowUpRight size={15} aria-hidden="true" /></Link>
      </footer>
    </div>
  );
}
