import Image from 'next/image';
import { Disc3, Plus } from 'lucide-react';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import './hero-sleeve.css';

const sleeveCopy = {
  'zh-CN': {
    caption: '内置示范曲', notes: '曲目手记', close: '收起手记', parts: '配器', bars: '小节',
    instruments: ['拨片贝斯', '主音吉他', '节奏吉他', '鼓组', '风琴'],
  },
  en: {
    caption: 'Featured demo', notes: 'Liner notes', close: 'Close notes', parts: 'Instrumentation', bars: 'bars',
    instruments: ['Picked bass', 'Lead guitar', 'Rhythm guitar', 'Drums', 'Organ'],
  },
};

export function HeroSleeve({ locale }: { locale: SiteLocale }) {
  const text = sleeveCopy[locale];
  return (
    <figure className="hero-art">
      <Image className="hero-photograph" src={demo.sleeveUrl} alt="" fill sizes="(max-width: 680px) 100vw, 54vw" loading="eager" fetchPriority="high" />
      <figcaption className="record-caption">
        <span className="record-credit"><Disc3 size={16} aria-hidden="true" />{text.caption}</span>
        <em lang="en">Daybreak Drive</em>
      </figcaption>
      <details className="record-notes">
        <summary>
          <Plus size={15} aria-hidden="true" /><span className="open-notes">{text.notes}</span><span className="close-notes">{text.close}</span>
        </summary>
        <div className="record-notes-sheet">
          <p>{text.parts}</p>
          <ul>{text.instruments.map(name => <li key={name}>{name}</li>)}</ul>
          <div className="record-specs">{demo.tempo} BPM <span> / </span> {demo.measures} {text.bars}</div>
        </div>
      </details>
    </figure>
  );
}
