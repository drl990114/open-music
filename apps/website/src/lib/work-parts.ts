import type { SiteLocale } from './locale';

export const workPartKinds = ['band', 'bass', 'melody'] as const;
export type WorkPartKind = (typeof workPartKinds)[number];

export const workPartScores = [
  { slug: 'stairwell-dust', score: 'score.gp', firstBar: 55,
    bass: { program: 34, label: { 'zh-CN': '拨片贝斯', en: 'Picked bass' } },
    melody: { program: 29, label: { 'zh-CN': '主音吉他', en: 'Lead guitar' } } },
  { slug: 'watertower-last-train', score: 'watertower-last-train.gp', firstBar: 25,
    bass: { program: 33, label: { 'zh-CN': '指弹贝斯', en: 'Fingered bass' } },
    melody: { program: 56, label: { 'zh-CN': '小号', en: 'Trumpet' } } },
] as const;

export type WorkPartScore = (typeof workPartScores)[number];

export function workPartSource(score: WorkPartScore, kind: WorkPartKind) {
  return `/works/${score.slug}-score-${kind}.flac`;
}

export function workPartLabel(score: WorkPartScore, kind: WorkPartKind, locale: SiteLocale) {
  return kind === 'band' ? (locale === 'en' ? 'Band' : '乐队') : score[kind].label[locale];
}
