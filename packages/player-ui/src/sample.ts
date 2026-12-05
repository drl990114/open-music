import type { SongDocument } from '@local-score/engine/model';
export { createWelcomeScore as createDemo } from '@local-score/engine/welcome-score';

export function createBlankScore(): SongDocument {
  return {
    title: 'Untitled', artist: '', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file',
    parts: [{ partId: 0, name: 'Guitar', instrumentId: 27, strings: 6, tuning: [64, 59, 55, 50, 45, 40], frets: 24,
      automations: { tempo: [{ measure: 0, position: 0, bpm: 120, type: 4 }] },
      measures: [{ signature: [4, 4], voices: [{ beats: [{ type: 1, duration: [1, 1], rest: true, notes: [{ rest: true }] }] }] }] }],
  };
}
