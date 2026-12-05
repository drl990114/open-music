import type { SiteLocale } from './locale';

export const missingScoreTitle = { 'zh-CN': '找不到这首曲谱', en: 'Score not found' };

interface WorkNotes {
  title: string;
  genre: string;
  note: string;
  cue: string;
}

interface ScoreWorkData {
  slug: string;
  bars: number;
  tracks: number;
  cueSeconds: number;
  duration: string;
  notes: Record<SiteLocale, WorkNotes>;
}

export const scoreWorks = [
  {
    slug: 'stairwell-dust', bars: 84, tracks: 5, cueSeconds: 114, duration: '3:01',
    notes: {
      'zh-CN': { title: '楼道里的灰', genre: '独立摇滚', note: '三把吉他从轻声分解走向失真。听第 56 小节，五轨在第一拍后同时停下，贝斯再把乐队带回来。', cue: '听合奏突然停下' },
      en: { title: 'Stairwell Dust', genre: 'Indie rock', note: 'Three guitars build from a clean arpeggio to distortion. In bar 56, all five parts cut out after the first beat. The bass brings the band back in.', cue: 'Hear the band drop out' },
    },
  },
  {
    slug: 'watertower-last-train', bars: 74, tracks: 7, cueSeconds: 64, duration: '3:00',
    notes: {
      'zh-CN': { title: '末班车驶过水塔', genre: '室内摇滚', note: '小号与次中音萨克斯交替应答。第 25 小节转入七拍，跟着贝斯数出三、二、二，听旋律如何越过小节线。', cue: '听七拍的转折' },
      en: { title: 'Last Train by the Water Tower', genre: 'Chamber rock', note: 'Trumpet and tenor sax trade phrases. At bar 25, count seven eighth notes in groups of three, two and two as the melody crosses the bar line.', cue: 'Hear the turn into 7/8' },
    },
  },
] as const satisfies readonly ScoreWorkData[];

export type ScoreWork = (typeof scoreWorks)[number];
export type WorkSlug = ScoreWork['slug'];

export function findScoreWork(slug: string) {
  return scoreWorks.find(work => work.slug === slug);
}

export function workPage(slug: WorkSlug): `works/${WorkSlug}` {
  return `works/${slug}`;
}
