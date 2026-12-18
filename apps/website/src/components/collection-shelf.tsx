import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { works, workPage } from '../lib/works';
import { WorkExcerpt } from './work-excerpt';
import styles from './collection-shelf.module.css';

export function CollectionShelf({ locale }: { locale: SiteLocale }) {
  const zh = locale === 'zh-CN';
  const collection = sitePath(locale, 'works');
  return (
    <section className={`site-container ${styles.shelf}`} aria-labelledby="collection-shelf-title">
      <div className={styles.head}>
        <h2 id="collection-shelf-title">{homeCopy[locale].collection}</h2>
        <Link href={collection}>{zh ? '查看全部' : 'View all'} <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className={styles.cards}>
        {works.map(work => {
          const { title, genre } = work.notes[locale];
          return <article key={work.slug} data-reveal="40">
            <WorkExcerpt src={`/works/${work.slug}-excerpt.mp3`} title={title} locale={locale}>
              <Image src={`/works/${work.slug}.webp`} alt="" width={960} height={960}
                sizes="(max-width: 760px) 90vw, (max-width: 1320px) 44vw, 556px" />
            </WorkExcerpt>
            <Link href={sitePath(locale, workPage(work.slug))} className={styles.track}>
              <div><h3>{title}</h3><p>{genre} <i aria-hidden="true">·</i> <bdi>{work.model}</bdi></p></div>
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
          </article>;
        })}
      </div>
    </section>
  );
}
