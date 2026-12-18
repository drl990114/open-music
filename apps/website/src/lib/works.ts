import { WELCOME_SCORE_TITLES } from '@local-score/engine/welcome-score-info';
import type { SiteLocale } from './locale';

export const scoreModel = 'GPT-6.2 Astra';
export const songModel = 'YuE2 3B';

export const exampleTitles = {
  demo: WELCOME_SCORE_TITLES,
  workflow: { 'zh-CN': '留白', en: 'Space' },
  practice: {
    guitar: { 'zh-CN': '折返', en: 'Turn' },
    bass: { 'zh-CN': '回环', en: 'Reprise' },
    piano: { 'zh-CN': '片刻', en: 'Moment' },
  },
} as const;

export const modelCreditLabel = {
  'zh-CN': '创作模型',
  en: 'Model',
} satisfies Record<SiteLocale, string>;

export const missingWorkTitle = { 'zh-CN': '找不到这首作品', en: 'Track not found' };

interface WorkNotes {
  title: string;
  genre: string;
  note: string;
  cue: string;
}

interface WorkData {
  slug: string;
  cueSeconds: number;
  duration: string;
  model: string;
  notes: Record<SiteLocale, WorkNotes>;
}

export const yue2Song = {
  kind: 'song', slug: 'light-up-the-night', model: songModel, cueSeconds: 7, duration: '0:53',
  chorus: ['我们把夜色唱亮', '让风带走旧的回响'],
  notes: {
    'zh-CN': {
      title: '余温', genre: '普通话流行', cue: '听一段人声',
      note: '从雨夜的末班地铁唱到天亮。人声与伴奏由本地 YuE2 生成。',
    },
    en: {
      title: 'Afterglow', genre: 'Mandarin pop', cue: 'Hear the vocals',
      note: 'A rainy train ride into dawn, with vocals and synth-pop backing generated locally with YuE2.',
    },
  },
} as const satisfies WorkData & { kind: 'song'; chorus: readonly string[] };

export const waterTowerScore = {
  kind: 'score', slug: 'watertower-last-train', model: 'GPT-6.3 Astra', bars: 76, tracks: 7, cueSeconds: 48, duration: '2:34',
  notes: {
    'zh-CN': { title: '远灯', genre: '室内摇滚', note: '同一句旋律，小号和次中音萨克斯轮流唱。第 25 小节转入七拍，跟着底鼓数三、二、二，听贝斯怎样把两小节连起来。', cue: '听七拍的转折' },
    en: { title: 'Distant Lights', genre: 'Chamber rock', note: 'Trumpet and tenor sax trade the same tune. In bar 25, count 3, 2, 2 with the kick and listen for the bass run across the bar line.', cue: 'Hear the turn into 7/8' },
  },
} as const satisfies WorkData & { kind: 'score'; bars: number; tracks: number };

export const scoreWorks = [waterTowerScore] as const;
export const works = [yue2Song, ...scoreWorks] as const;

export type Work = (typeof works)[number];
export type WorkSlug = Work['slug'];

export function findWork(slug: string) {
  return works.find(work => work.slug === slug);
}

export function workPage<Slug extends WorkSlug>(slug: Slug): `works/${Slug}` {
  return `works/${slug}`;
}
