import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createServer } from 'vite';
import { bundledSoundfont, prepareSoundfont } from './prepare-soundfonts.mjs';

const root = join(import.meta.dirname, '..');
const sampleRate = 44100;
const headerBytes = 44;
const frameBytes = 4; // Stereo PCM16 from the desktop WAV exporter.
const outputGain = 10 ** (4 / 20); // Fixed +4 dB on both versions.
// Recorded_GM programs 27 and 33 use FreePats FSBS Clean Guitar and
// Andrea Biasior's Finger Bass YR. Both instrument sources are CC0.
const lead = { partId: 0, name: 'Lead guitar', instrumentId: 27, tuning: [64, 59, 55, 50, 45, 40], volume: 103, velocities: [91, 82, 88, 80] };
const bass = { partId: 1, name: 'Bass', instrumentId: 33, tuning: [43, 38, 33, 28], volume: 96, velocities: [90, 70, 82, 75] };

function makePart(instrument, score, pitchesForBar) {
  const { velocities, tuning, ...part } = instrument;
  return {
    ...part, tuning, strings: tuning.length, frets: 24, midiChannel: part.partId,
    automations: { tempo: [{ measure: 0, position: 0, bpm: score.tempo, type: score.beatUnit }] },
    measures: score.bars.map(bar => ({
      signature: [score.beatsPerBar, score.beatUnit],
      voices: [{ beats: pitchesForBar(bar).map((pitch, beat) => {
        const rhythm = { type: score.beatUnit, duration: [1, score.beatUnit] };
        if (pitch === null) return { ...rhythm, rest: true, notes: [{ rest: true }] };
        const string = tuning.findIndex(open => pitch >= open && pitch - open <= 24);
        if (string === -1) throw new Error(`Pitch ${pitch} outside ${part.name} tuning`);
        return { ...rhythm, notes: [{ string, fret: pitch - tuning[string], velocity: velocities[beat] }] };
      }) }],
    })),
  };
}

// Blend to zero at loop boundaries with a half-cosine envelope. It has zero
// slope at both ends and leaves every sample outside the short ramp untouched.
function fade(distance, frames) {
  return distance >= frames ? 1 : (1 - Math.cos(Math.PI * distance / frames)) / 2;
}

function mixComparison(score, shared, removed) {
  const frames = Math.round(score.duration * sampleRate);
  const expectedBytes = headerBytes + frames * frameBytes;
  if (shared.length !== expectedBytes || removed.length !== expectedBytes) throw new Error('Rendered duration differs from score clock');
  const original = Buffer.from(shared);
  const candidate = Buffer.from(shared);
  const beatFrames = 60 / score.tempo * sampleRate;
  const cuts = [0, score.selection.start, score.selection.end, score.duration].map(seconds => Math.round(seconds * sampleRate));
  const seamFade = Math.round(sampleRate * 0.004);
  const releaseFade = Math.round(sampleRate * 0.025);
  const changed = score.bars.flatMap(bar => bar.candidate.map((pitch, i) => pitch === null && bar.original[i] !== null));
  for (let beat = 0; beat < changed.length; beat++) {
    const start = Math.round(beat * beatFrames);
    const end = Math.round((beat + 1) * beatFrames);
    for (let i = start; i < end; i++) {
      let seam = 1;
      for (const cut of cuts) {
        const distance = i < cut ? cut - i - 1 : i - cut;
        if (distance < seamFade) seam = Math.min(seam, fade(distance, seamFade));
      }
      // Only the four removed guitar attacks differ. Taper their releases before
      // the next beat; all retained guitar and bass samples come from one render.
      const noteGain = changed[beat] ? fade(i - start, seamFade) * fade(end - i - 1, releaseFade) : 0;
      for (let channel = 0; channel < 2; channel++) {
        const offset = headerBytes + i * frameBytes + channel * 2;
        const base = shared.readInt16LE(offset);
        const common = Math.round(base * seam * outputGain);
        const mixed = Math.round((base + noteGain * removed.readInt16LE(offset)) * seam * outputGain);
        if (Math.max(Math.abs(common), Math.abs(mixed)) > 32767) throw new Error('Mix clipped; lower both track volumes');
        original.writeInt16LE(mixed, offset);
        candidate.writeInt16LE(common, offset);
      }
    }
  }
  return { original, candidate };
}

function withCredits(wav, title, revision, scoreDigest) {
  const comment = Buffer.from(`${title} (${revision}), OpenMusic. FreePats FSBS Clean Guitar and Finger Bass YR (Andrea Biasior), CC0. Score SHA-256: ${scoreDigest}\0`);
  const list = Buffer.alloc(20 + comment.length + comment.length % 2);
  list.write('LIST', 0);
  list.writeUInt32LE(list.length - 8, 4);
  list.write('INFOICMT', 8);
  list.writeUInt32LE(comment.length, 16);
  comment.copy(list, 20);
  const result = Buffer.concat([wav, list]);
  result.writeUInt32LE(result.length - 8, 4);
  return result;
}

await prepareSoundfont(bundledSoundfont);
const vite = await createServer({
  root, configFile: false, appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  ssr: { noExternal: [/^@local-score\//] },
});
try {
  const [{ workflowScore: score, workflowExcerptSource }, { renderScoreWav }, { defaultSoundfont }, soundfont] = await Promise.all([
    vite.ssrLoadModule('/apps/website/src/lib/workflow-score.ts'),
    vite.ssrLoadModule('/packages/score-tools/src/exporter.ts'),
    vite.ssrLoadModule('/packages/player-ui/src/soundfonts.ts'),
    readFile(bundledSoundfont.outputPath),
  ]);
  const render = async parts => {
    const song = { title: score.title, artist: 'OpenMusic', songId: 0, revisionId: 0, defaultTrack: 0, source: 'file', parts };
    const wav = await renderScoreWav(song, { soundfont, sampleRate, gain: defaultSoundfont.gain, tailSeconds: 0 });
    return Buffer.from(wav.bytes);
  };
  const shared = await render([makePart(lead, score, bar => bar.candidate), makePart(bass, score, bar => bar.bassMidi)]);
  const removed = await render([makePart(lead, score, bar => bar.original.map((pitch, i) => bar.candidate[i] === null ? pitch : null))]);
  const mixes = mixComparison(score, shared, removed);
  const source = JSON.parse(await readFile(join(root, 'apps/website/src/lib/workflow-score.json'), 'utf8'));
  const scoreDigest = createHash('sha256').update(JSON.stringify(source)).digest('hex');
  const startFrame = Math.round(score.selection.start * sampleRate);
  const endFrame = Math.round(score.selection.end * sampleRate);
  for (const [revision, bytes] of Object.entries(mixes)) {
    const fullRecording = join(root, 'apps/website/public', score.sources[revision]);
    await writeFile(fullRecording, withCredits(bytes, score.title, revision, scoreDigest));
    // Keep the full take available and transfer only the two looped bars to the A/B player.
    execFileSync('ffmpeg', [
      '-v', 'error', '-nostdin', '-y', '-i', fullRecording,
      '-af', `atrim=start_sample=${startFrame}:end_sample=${endFrame}`,
      // WebKit's native player rounds a partial last FLAC block up to a whole block.
      '-c:a', 'flac', '-compression_level', '8', '-frame_size', String(sampleRate / 10), '-metadata_header_padding', '0',
      join(root, 'apps/website/public', workflowExcerptSource(revision)),
    ]);
  }
} finally {
  await vite.close();
}
