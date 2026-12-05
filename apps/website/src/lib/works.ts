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
      note: '从雨夜的末班地铁写到天亮。把分段歌词和合成器流行风格交给本地 YuE2，生成这首带人声与伴奏的歌曲。',
    },
    en: {
      title: 'Afterglow', genre: 'Mandarin pop', cue: 'Hear the vocals',
      note: 'From the last train on a rainy night to the first light of morning. A local YuE2 service turned the lyrics and a synth-pop prompt into this song with vocals and accompaniment.',
    },
  },
} as const satisfies WorkData & { kind: 'song'; chorus: readonly string[] };

export const waterTowerScore = {
  kind: 'score', slug: 'watertower-last-train', model: scoreModel, bars: 74, tracks: 7, cueSeconds: 64, duration: '3:00',
  notes: {
    'zh-CN': { title: '远灯', genre: '室内摇滚', note: '小号与次中音萨克斯交替应答。第 25 小节跟着底鼓、军鼓、底鼓数出三、二、二，留意贝斯在下一小节前抢进的那颗短音。', cue: '听七拍的转折' },
    en: { title: 'Distant Lights', genre: 'Chamber rock', note: 'Trumpet and tenor sax trade phrases. At bar 25, the kick, snare and kick mark out three, two, two. Listen for the short bass pickup just before the next downbeat.', cue: 'Hear the turn into 7/8' },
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
