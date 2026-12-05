import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { homeCopy } from '../lib/home-copy';
import { sitePath, type SiteLocale } from '../lib/locale';
import { modelCreditLabel, works, workPage } from '../lib/works';
import { WorkExcerpt } from './work-excerpt';
import styles from './collection-shelf.module.css';

export function CollectionShelf({ locale }: { locale: SiteLocale }) {
  const zh = locale === 'zh-CN';
  const collection = sitePath(locale, 'works');
  return (
    <section className={styles.shelf} aria-labelledby="collection-shelf-title">
      <div className={styles.head}>
        <h3 id="collection-shelf-title">{homeCopy[locale].collection}</h3>
        <Link href={collection}>{zh ? '听全曲，下载谱' : 'Full tracks & scores'} <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className={styles.cards}>
        {works.map(work => {
          const { title, genre } = work.notes[locale];
          return <article key={work.slug}>
            <WorkExcerpt src={`/works/${work.slug}-excerpt.mp3`} title={title} locale={locale}>
              <Image src={`/works/${work.slug}.webp`} alt="" width={960} height={960}
                sizes="(max-width: 680px) 45vw, (max-width: 1450px) 44vw, 650px" />
            </WorkExcerpt>
            <Link href={sitePath(locale, workPage(work.slug))} className={styles.track}>
              <div><h4>{title}</h4><p>{genre} <i aria-hidden="true">·</i> {modelCreditLabel[locale]} <bdi>{work.model}</bdi></p></div>
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
          </article>;
        })}
      </div>
    </section>
  );
}
