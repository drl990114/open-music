import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { sitePath, type SiteLocale } from '../lib/locale';
import { missingScoreTitle, scoreWorks, workPage } from '../lib/works';
import styles from './works-page.module.css';

export function MissingScore({ locale }: { locale: SiteLocale }) {
  return <div className={styles.page}>
    <title>{`${missingScoreTitle[locale]} — OpenMusic`}</title>
    <header className={styles.header}>
      <Link href={sitePath(locale, 'home')} className="brand">
        <Image src="/openmusic.svg" width={34} height={34} alt="" /><span>OpenMusic</span>
      </Link>
      <small className={styles.origin}>404</small>
    </header>
    <main className={`${styles.main} ${styles.missing}`}>
      <h1>{missingScoreTitle[locale]}</h1>
      <Link className={styles.breadcrumb} href={sitePath(locale, 'works')}>
        {locale === 'en' ? 'Browse the score collection' : '浏览曲谱选集'} <ArrowRight size={16} aria-hidden="true" />
      </Link>
      {scoreWorks.map(work => <Link className={styles.nextTrack} key={work.slug} href={sitePath(locale, workPage(work.slug))}>
        <Image alt="" src={`/works/${work.slug}.webp`} width={72} height={72} sizes="72px" />
        <span><small>{work.notes[locale].genre}</small><strong>{work.notes[locale].title}</strong></span>
        <ArrowUpRight size={19} aria-hidden="true" />
      </Link>)}
    </main>
  </div>;
}
