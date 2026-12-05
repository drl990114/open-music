import { Plus } from 'lucide-react';
import { demo } from '../lib/demo';
import type { SiteLocale } from '../lib/locale';
import { HeroListenLink } from './hero-listen-link';
import { FloatingDetails } from './floating-details';
import './hero-recording.css';

const credits = {
  'zh-CN': {
    caption: '原创示范曲', notes: '曲目手记', close: '收起手记', parts: '配器', bars: '小节',
    instruments: ['拨片贝斯', '主音吉他', '节奏吉他', '鼓组', '风琴'],
  },
  en: {
    caption: 'Original recording', notes: 'Liner notes', close: 'Close notes', parts: 'Instrumentation', bars: 'bars',
    instruments: ['Picked bass', 'Lead guitar', 'Rhythm guitar', 'Drums', 'Organ'],
  },
};

export function HeroRecording({ locale }: { locale: SiteLocale }) {
  const text = credits[locale];
  return (
    <div className="hero-art">
      <p className="record-caption">{text.caption} <span>{demo.tempo} BPM</span></p>
      <div className="record-credit-row">
        <HeroListenLink locale={locale} bassCue />
        <FloatingDetails className="record-notes">
          <summary>
            <span className="open-notes">{text.notes}</span><span className="close-notes">{text.close}</span><Plus size={15} aria-hidden="true" />
          </summary>
          <div className="record-notes-sheet">
            <p>{text.parts}</p>
            <ul>{text.instruments.map(name => <li key={name}>{name}</li>)}</ul>
            <div className="record-specs">{demo.tempo} BPM <span> / </span> {demo.measures} {text.bars}</div>
          </div>
        </FloatingDetails>
      </div>
    </div>
  );
}
