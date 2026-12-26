import score from './workflow-score.json';
import { exampleTitles } from './works';

export type WorkflowRevision = keyof typeof score.sources;

export function workflowExcerptSource(revision: WorkflowRevision) {
  return `/audio/night-drive-${revision}-loop.flac`;
}

// The bottom treble staff line is E4. Each position is one staff line or space.
const staffMidi = [64, 65, 67, 69, 71, 72];
const bars = score.bars.map(bar => {
  const original = bar.lead;
  const candidate = original.map((pitch, index) => bar.rests.includes(index + 1) ? null : pitch);
  return {
    chord: bar.chord, original, candidate, bassMidi: bar.bass,
    before: original.map(pitch => staffMidi.indexOf(pitch)),
    after: candidate.map(pitch => pitch === null ? null : staffMidi.indexOf(pitch)),
    bass: bar.bass.map(pitch => pitch === bar.bass[0] ? 1 : 2),
  };
});
const beats = bars.length * score.beatsPerBar;
const secondsPerBeat = 60 / score.tempo;
const secondsPerBar = score.beatsPerBar * secondsPerBeat;
const editedBars = score.bars.map((bar, index) => bar.rests.length ? index : -1).filter(index => index >= 0);

export const workflowScore = {
  title: exampleTitles.workflow.en, tempo: score.tempo, beatsPerBar: score.beatsPerBar, beatUnit: score.beatUnit,
  bars, beats, duration: beats * secondsPerBeat, sources: score.sources,
  selection: {
    firstBeat: Math.min(...editedBars) * score.beatsPerBar,
    beatCount: (Math.max(...editedBars) - Math.min(...editedBars) + 1) * score.beatsPerBar,
    start: Math.min(...editedBars) * secondsPerBar,
    end: (Math.max(...editedBars) + 1) * secondsPerBar,
  },
};

export function workflowWaveExcerpt(revision: WorkflowRevision) {
  const { start, end } = workflowScore.selection;
  return `${workflowScore.sources[revision]}#t=${start},${end}`;
}
