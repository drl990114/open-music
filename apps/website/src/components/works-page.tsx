import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { LanguageSwitch } from './language-switch';
import { MissingScore } from './missing-score';
import { WorkPartAudition } from './work-part-audition';
import { WorkScoreExcerpt } from './work-score-excerpt';
import { WorkRecording } from './work-recording';
import { sitePath, type SiteLocale } from '../lib/locale';
import { findScoreWork, scoreWorks, workPage, type ScoreWork } from '../lib/works';
import styles from './works-page.module.css';

export const worksMetadata = {
  'zh-CN': { title: '曲谱选集 — OpenMusic', description: '试听两首原创多轨器乐作品，跟着段落提示听编曲，下载同一份 Guitar Pro 曲谱。' },
  en: { title: 'Score collection — OpenMusic', description: 'Listen to two original multitrack instrumentals, jump to a detail in the arrangement, and take the Guitar Pro score with you.' },
};
const copy = {
  'zh-CN': { skip: '跳到主要内容', home: '官网首页', title: '曲谱选集', description: '两首原创器乐作品。听完整编曲，也可以从一次停顿、一次转拍开始，打开曲谱看它如何写成。', tracks: '轨', bars: '小节', download: '下载曲谱', credits: '录音采样与许可', origin: 'AI 原创曲谱 · OpenMusic 本地渲染', back: '回到试听室', open: '单曲页', next: '下一首' },
  en: { skip: 'Skip to main content', home: 'Homepage', title: 'Score collection', description: 'Two original instrumentals, with their scores. Hear the whole arrangement or drop in for a sudden silence and a change of meter.', tracks: 'tracks', bars: 'bars', download: 'Download score', credits: 'Recording credits', origin: 'AI-composed scores · Rendered in OpenMusic', back: 'Back to the listening room', open: 'Track page', next: 'Next track' },
};

function WorkArticle({ work, locale, featured, eager }: { work: ScoreWork; locale: SiteLocale; featured?: boolean; eager?: boolean }) {
  const notes = work.notes[locale];
  const text = copy[locale];
  const path = `/works/${work.slug}`;
  const Heading = featured ? 'h1' : 'h2';
  return (
    <article id={work.slug} className={featured ? `${styles.work} ${styles.featured}` : styles.work} aria-labelledby={`${work.slug}-title`}>
      <div className={styles.label}>
        <span>{notes.genre}</span>
        <span><bdi>{work.tracks}</bdi> {text.tracks} <i>·</i> <bdi>{work.bars}</bdi> {text.bars}</span>
      </div>
      <Heading className={styles.title} id={`${work.slug}-title`}>{notes.title}</Heading>
      <WorkRecording locale={locale} title={notes.title} source={path + '.mp3'} cueSeconds={work.cueSeconds} cue={notes.cue}
        duration={work.duration} artwork={path + '.webp'} cover={<>
          <Image src={path + '.webp'} alt="" width={960} height={960} loading={eager ? 'eager' : 'lazy'}
            sizes="(max-width: 680px) 90vw, (max-width: 1320px) 44vw, 570px" />
          <span className={styles.duration}>{work.duration}</span>
        </>} />
      <p className={styles.notes}>{notes.note}</p>
      <div className={styles.tools}>
        <a className={styles.download} href={path + '.gp'} download aria-label={`${text.download} Guitar Pro · ${notes.title}`}
          aria-describedby={featured ? `${work.slug}-import` : undefined}>
          <ArrowDownToLine size={17} aria-hidden="true" />{text.download} <small>Guitar Pro</small>
        </a>
        {!featured && <Link className={styles.permalink} id={work.slug + '-permalink'} href={sitePath(locale, workPage(work.slug))}>
          {text.open} <ArrowUpRight size={14} aria-hidden="true" /><span className="sr-only"> · {notes.title}</span>
        </Link>}
        {featured && <p className={styles.importHint} id={`${work.slug}-import`}>{locale === 'en'
          ? 'In OpenMusic, choose Import score and select the downloaded .gp file.'
          : '在 OpenMusic 点「导入曲谱」，选择下载的 .gp 文件。'}</p>}
      </div>
      <WorkScoreExcerpt slug={work.slug} locale={locale} open={featured}>
        <WorkPartAudition slug={work.slug} locale={locale} />
      </WorkScoreExcerpt>
    </article>
  );
}

export function WorkDetail({ locale, slug }: { locale: SiteLocale; slug: string }) {
  const work = findScoreWork(slug);
  return work ? <WorksPage locale={locale} selected={work} /> : <MissingScore locale={locale} />;
}

export function WorksPage({ locale, selected }: { locale: SiteLocale; selected?: ScoreWork }) {
  const text = copy[locale];
  const home = sitePath(locale, 'home');
  const list = sitePath(locale, 'works');
  const nextWork = selected && scoreWorks.find(work => work.slug !== selected.slug);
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
          <Link href={list + '#' + selected.slug} className={styles.breadcrumb}><ArrowLeft size={16} aria-hidden="true" />{text.title}</Link>
          <WorkArticle key={selected.slug} locale={locale} work={selected} featured eager />
          {nextWork && <Link href={sitePath(locale, workPage(nextWork.slug))} className={styles.nextTrack}>
            <Image src={`/works/${nextWork.slug}.webp`} alt="" width={72} height={72} sizes="72px" />
            <span><small>{text.next}</small><strong>{nextWork.notes[locale].title}</strong></span><ArrowRight size={21} aria-hidden="true" />
          </Link>}
        </> : <>
          <div className={styles.intro}><h1>{text.title}</h1><p>{text.description}</p></div>
          <div className={styles.works}>
            {scoreWorks.map((work, index) => <WorkArticle locale={locale} work={work} key={work.slug} eager={index === 0} />)}
          </div>
        </>}
      </main>
      <footer className={styles.footer}>
        <Link href={home + '#listen'}><ArrowLeft size={15} aria-hidden="true" />{text.back}</Link>
        <small className={styles.origin}>{text.origin}</small>
        <Link href={sitePath(locale, 'credits') + '#collection-credits'}>{text.credits}<ArrowUpRight size={15} aria-hidden="true" /></Link>
      </footer>
    </div>
  );
}
