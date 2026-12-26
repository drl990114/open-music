import type { SiteLocale } from './locale';

export const workPartKinds = ['band', 'bass', 'melody'] as const;
export type WorkPartKind = (typeof workPartKinds)[number];

export const workPartScores = [
  { slug: 'watertower-last-train', firstBar: 25, groups: [3, 2, 2],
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
