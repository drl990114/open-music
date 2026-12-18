import audio from './demo-audio.json';
import { exampleTitles } from './works';

export const demo = {
  ...audio,
  titles: exampleTitles.demo,
  audioUrl: `/audio/daybreak-drive.mp3?v=${audio.audioSha256Prefix}`,
  scoreUrl: '/scores/daybreak-drive.gp',
  sleeveUrl: '/art/daybreak-live.webp',
  coverUrl: '/art/daybreak-drive.webp',
};

// The demo stays in 4/4 throughout. Its recording includes a natural
// reverb tail, so locate each cue by its score bars at the recorded tempo.
export const secondsPerBar = 4 * 60 / demo.tempo;

export const bassBreak = { id: 'bass', firstBar: 33, lastBar: 36 } as const;
export const demoCues = [
  { id: 'bridge', firstBar: 29, lastBar: 32 },
  bassBreak,
  { id: 'guitar', firstBar: 37, lastBar: 44 },
] as const;

export function cueRange(cue: typeof demoCues[number]) {
  return { start: (cue.firstBar - 1) * secondsPerBar, end: cue.lastBar * secondsPerBar };
}

export function formatDemoTime(seconds: number) {
  const wholeSeconds = Math.floor(Math.max(0, seconds));
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}
