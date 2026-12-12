'use client';

import { CircleHelp } from 'lucide-react';
import { demo } from '../lib/demo';
import { useSampleRecording } from './sample-player';
import { HeroListenLink } from './hero-listen-link';
import { FloatingDetails } from './floating-details';
import './hero-recording.css';

const credits = {
  'zh-CN': {
    caption: '原创示范曲', notes: '曲目手记', close: '收起手记', parts: '配器', bars: '小节',
    instruments: ['拨片贝斯', '主音吉他', '节奏吉他', '鼓组', '风琴'],
  },
  en: {
    caption: 'Demo', notes: 'Liner notes', close: 'Close notes', parts: 'Instrumentation', bars: 'bars',
    instruments: ['Picked bass', 'Lead guitar', 'Rhythm guitar', 'Drums', 'Organ'],
  },
};

export function HeroRecording() {
  const { locale, heroTimeline, time, failure } = useSampleRecording();
  const text = credits[locale];
  return (
    <div className="hero-art" role="group" aria-label={demo.titles[locale]} data-hero-enter="3">
      <HeroListenLink />
      <div className="record-take">
        <strong className="record-title">{demo.titles[locale]}</strong>
        <FloatingDetails className="record-notes">
          <summary>
            {text.caption} · {demo.tempo} BPM
            <span className="sr-only open-notes">{text.notes}</span><span className="sr-only close-notes">{text.close}</span>
            <CircleHelp size={13} aria-hidden="true" />
          </summary>
          <div className="record-notes-sheet">
            <p>{text.parts}</p>
            <ul>{text.instruments.map(name => <li key={name}>{name}</li>)}</ul>
            <div className="record-specs">{demo.tempo} BPM <span> / </span> {demo.measures} {text.bars}</div>
          </div>
        </FloatingDetails>
      </div>
      <div className="record-timeline">{heroTimeline}{time}</div>
      <HeroListenLink bassCue />
      {failure}
    </div>
  );
}
