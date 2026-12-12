import Image from 'next/image';
import { ChevronDown } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { SiteLocale } from '../lib/locale';
import styles from './work-score-excerpt.module.css';

const excerpts = [
  {
    slug: 'watertower-last-train', bars: '25–26', meter: '7/8', height: 122, compactHeight: 208,
    'zh-CN': {
      part: '小号', alt: '第 25–26 小节的小号五线谱，速度为 105 BPM，拍号变为 7/8',
      note: '第 25 小节按 3 + 2 + 2 数，前两个音占三格。第 26 小节最后两格休止。',
    },
    en: {
      part: 'Trumpet', alt: 'Trumpet in bars 25–26, where the score changes to 7/8 at 105 BPM',
      note: 'Count bar 25 in groups of 3 + 2 + 2. The first two notes span three eighths. Rest for the last two eighths of bar 26.',
    },
  },
] as const;

// The 681–900px layout still shows two work cards, each about as narrow as a phone.
const narrowPaper = 'screen and (max-width: 420px), screen and (min-width: 681px) and (max-width: 900px)';

export function WorkScoreExcerpt({ slug, locale, children, open }: { slug: string; locale: SiteLocale; children?: ReactNode; open?: boolean }) {
  const excerpt = excerpts.find(item => item.slug === slug);
  if (!excerpt) return null;
  const text = excerpt[locale];
  const source = `/works/${slug}-score`;
  return <details id={slug + '-score-parts'} className={styles.study} data-reading-section="" open={open}>
    <summary>
      <span>{locale === 'en' ? 'Score & parts' : '谱例与分轨'}</span>
      <span className={styles.range}>{locale === 'en' ? `Bars ${excerpt.bars}` : `第 ${excerpt.bars} 小节`}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
    <figure className={open ? `${styles.figure} ${styles.spread}` : styles.figure}>
      <div className={styles.paper}>
        <div className={styles.printHeading}><strong>{text.part}</strong><span>{excerpt.meter}</span></div>
        <picture style={{ '--printed-score': `url("${source}.svg")`, '--printed-ratio': `420 / ${excerpt.height}` } as CSSProperties}>
          <source media={narrowPaper} srcSet={source + '-compact.svg'} width={288} height={excerpt.compactHeight} />
          <Image src={source + '.svg'} width={420} height={excerpt.height} alt={text.alt} loading="eager" unoptimized />
        </picture>
      </div>
      <figcaption><p>{text.note}</p>{children}</figcaption>
    </figure>
  </details>;
}
