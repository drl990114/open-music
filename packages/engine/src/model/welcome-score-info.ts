// Historical project identity stays stable across changes to the arrangement and title.
export const WELCOME_SCORE_ID = 'open-horizon-v1';
export const WELCOME_SCORE_TITLES = { 'zh-CN': '破晓', en: 'Daybreak' } as const;
export const WELCOME_SCORE_TITLE = WELCOME_SCORE_TITLES['zh-CN'];
const tempo = 144;
const measures = 60;
export const WELCOME_SCORE_TIMING = { tempo, measures, durationSeconds: measures * 4 * 60 / tempo } as const;
export const WELCOME_SCORE_METADATA = {
  title: WELCOME_SCORE_TITLE, artist: 'OpenMusic · Original demo', songId: 0, revisionId: 0,
} as const;
