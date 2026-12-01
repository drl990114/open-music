'use client';

import Image from 'next/image';
import { RotateCw } from 'lucide-react';
import { useId, useState } from 'react';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import './hero-sleeve.css';

const sleeveCopy = {
  'zh-CN': {
    front: '翻看封底', back: '返回封面', caption: '内置示范曲', parts: '曲目配器', bars: '小节',
    instruments: ['拨片贝斯', '主音吉他', '节奏吉他', '鼓组', '风琴'],
  },
  en: {
    front: 'Sleeve notes', back: 'Front cover', caption: 'Demo', parts: 'Instrumentation', bars: 'bars',
    instruments: ['Picked bass', 'Lead guitar', 'Rhythm guitar', 'Acoustic drums', 'Organ'],
  },
};

export function HeroSleeve({ locale }: { locale: SiteLocale }) {
  const text = sleeveCopy[locale];
  const [flipped, setFlipped] = useState(false);
  const notesId = useId();
  const action = flipped ? text.back : text.front;

  return (
    <figure className="hero-art" data-flipped={flipped}>
      <span className="record-stage" aria-hidden="true">
        <span className="record-disc">
          <span className="record-print">
            <Image className="record-grooves" src="/art/vinyl-label.webp" alt="" width={520} height={520} sizes="(max-width: 680px) 55vw, 32vw" />
            <span className="record-label">
              <Image src={demo.sleeveUrl} alt="" width={160} height={160} sizes="(max-width: 680px) 22vw, 12vw" />
            </span>
          </span>
        </span>
        <span className="record-jacket">
          <span className="jacket-front">
            <Image src={demo.sleeveUrl} alt="" width={1100} height={1100} sizes="(max-width: 680px) 67vw, (max-width: 1399px) 34vw, 466px" loading="eager" fetchPriority="high" />
            <span className="jacket-imprint">OPENMUSIC<span className="stereo-mark" /></span>
            <span className="jacket-title">Daybreak Drive</span>
          </span>
          <span className="jacket-back">
            <span className="jacket-imprint">OPENMUSIC<span className="stereo-mark" /></span>
            <span className="notes-title">Daybreak<br /><i>Drive</i></span>
            <span className="notes-parts">
              {text.instruments.map((part, index) => <span key={part}><i>{String(index + 1).padStart(2, '0')}</i>{part}</span>)}
            </span>
            <span className="notes-tempo">{demo.tempo} BPM <span>/</span> {demo.measures} {text.bars}</span>
          </span>
        </span>
      </span>
      <figcaption className="sleeve-caption">
        <span className="sleeve-caption-title">
          <span className="caption-rule" aria-hidden="true" />{text.caption}<span aria-hidden="true">/</span>
          <em lang="en">Daybreak Drive</em>
        </span>
        <button className="sleeve-action" type="button" aria-expanded={flipped} aria-controls={notesId} onClick={() => setFlipped(value => !value)}>
          <RotateCw size={16} aria-hidden="true" />{action}
        </button>
      </figcaption>
      <noscript><style>{'.hero-art .sleeve-action { display: none; }'}</style></noscript>
      <p hidden={!flipped} id={notesId} className="sr-only">{text.parts} · {text.instruments.join(' / ')} · {demo.tempo} BPM · {demo.measures} {text.bars}</p>
    </figure>
  );
}
