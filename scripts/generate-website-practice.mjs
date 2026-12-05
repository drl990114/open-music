// From the repository root: node scripts/generate-website-practice.mjs (requires FFmpeg with libmp3lame).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import { bundledSoundfont, prepareSoundfont } from './prepare-soundfonts.mjs';

const root = join(import.meta.dirname, '..');
const website = join(root, 'apps/website');
const directory = join(website, 'public/practice');
const masters = [
  { instrument: 'guitar', gainDb: 7.7, credit: 'FreePats FSBS Clean Guitar (CC0 1.0)' },
  { instrument: 'bass', gainDb: 9.7, credit: 'FreePats Finger Bass YR, Andrea Biasior (CC0 1.0)' },
  { instrument: 'piano', gainDb: 8.7, credit: 'YDP Grand Piano: Dr. Mikhail Krishtal and team, Zenph Studios / Roberto, FreePats. CC BY 3.0. https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html ; https://creativecommons.org/licenses/by/3.0/' },
];

await prepareSoundfont(bundledSoundfont);
const vite = await createServer({
  root, configFile: false, appType: 'custom', server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true }, ssr: { noExternal: [/^@local-score\//] },
});
const temporary = await mkdtemp(join(website, '.practice-render-'));
try {
  const [{ importGuitarPro }, { renderScoreWav }, { compilePerformance }, { defaultSoundfont }, soundfont] = await Promise.all([
    vite.ssrLoadModule('/packages/importers/src/guitar-pro.ts'),
    vite.ssrLoadModule('/packages/score-tools/src/exporter.ts'),
    vite.ssrLoadModule('/packages/engine/src/independent/performance.ts'),
    vite.ssrLoadModule('/packages/player-ui/src/soundfonts.ts'),
    readFile(bundledSoundfont.outputPath),
  ]);
  for (const { instrument, gainDb, credit } of masters) {
    const gp = await readFile(join(directory, instrument + '.gp'));
    const score = await importGuitarPro(gp);
    const lastBar = compilePerformance(score).bars.at(-1);
    if (!lastBar) throw new Error(`No playable bars in ${instrument}.gp`);
    const end = lastBar.end / 1000;
    const fade = 0.013;
    const recording = await renderScoreWav(score, { soundfont, sampleRate: 44100, gain: defaultSoundfont.gain, tailSeconds: 4 });
    if (recording.warnings.length) throw new Error(recording.warnings.join('\n'));
    const wav = join(temporary, instrument + '.wav');
    await writeFile(wav, recording.bytes);
    const hash = createHash('sha256').update(gp).digest('hex');
    execFileSync('ffmpeg', [
      '-v', 'error', '-nostdin', '-i', wav,
      '-af', `volume=${gainDb}dB,atrim=duration=${end},afade=t=out:st=${end - fade}:d=${fade}`,
      '-codec:a', 'libmp3lame', '-q:a', '4',
      '-metadata', `artist=${score.artist}`, '-metadata', `title=${score.title}`,
      '-metadata', `comment=${credit}. OpenMusic study rendered from GP SHA-256 ${hash}`,
      join(temporary, instrument + '.mp3'),
    ]);
    console.info(`${score.title} · ${end.toFixed(3)}s`);
  }
  for (const { instrument } of masters) {
    const file = instrument + '.mp3';
    await rename(join(temporary, file), join(directory, file));
  }
} finally {
  await vite.close();
  await rm(temporary, { recursive: true, force: true });
}
