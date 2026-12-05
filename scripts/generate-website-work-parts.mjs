// Regenerate the three two-bar recordings for each printed score excerpt.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createServer } from 'vite';
import { bundledSoundfont, prepareSoundfont } from './prepare-soundfonts.mjs';

const root = join(import.meta.dirname, '..');
const website = join(root, 'apps/website');
const output = join(website, 'public/works');
const sampleRate = 44100;
await prepareSoundfont(bundledSoundfont);
const vite = await createServer({
  root, configFile: false, appType: 'custom', server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true }, ssr: { noExternal: [/^@local-score\//] },
});
const scratch = await mkdtemp(join(website, '.score-loop-'));
try {
  const [{ workPartScores, workPartKinds, workPartSource }, { compilePerformance }, { importGuitarPro },
    { renderScoreWav }, { defaultSoundfont }, soundfont] = await Promise.all([
    vite.ssrLoadModule('/apps/website/src/lib/work-parts.ts'),
    vite.ssrLoadModule('/packages/engine/src/independent/performance.ts'),
    vite.ssrLoadModule('/packages/importers/src/guitar-pro.ts'),
    vite.ssrLoadModule('/packages/score-tools/src/exporter.ts'),
    vite.ssrLoadModule('/packages/player-ui/src/soundfonts.ts'),
    readFile(bundledSoundfont.outputPath),
  ]);
  await mkdir(output, { recursive: true });
  const rendered = [];
  for (const piece of workPartScores) {
    const bytes = await readFile(join(root, 'public/sample', piece.slug, piece.score));
    const hash = createHash('sha256').update(bytes).digest('hex');
    const song = await importGuitarPro(bytes);
    const { bars } = compilePerformance(song);
    const index = bars.findIndex(bar => bar.sourceMeasure === piece.firstBar - 1);
    if (index < 0 || bars[index + 1]?.sourceMeasure !== piece.firstBar) throw new Error(`Missing consecutive score bars in ${piece.slug}`);
    const startFrame = Math.round(bars[index].start * sampleRate / 1000);
    const endFrame = Math.round(bars[index + 1].end * sampleRate / 1000);
    const frames = endFrame - startFrame;
    // WebKit's native media document rounds up a partial FLAC block. Prefer blocks that divide the score.
    let blockSize = Math.min(4096, frames);
    while (blockSize > 16 && frames % blockSize !== 0) blockSize--;
    const span = `Bars ${piece.firstBar}–${piece.firstBar + 1}. Source frames ${startFrame}–${endFrame} at ${sampleRate} Hz.`;
    for (const kind of workPartKinds) {
      const matches = kind === 'band' ? [] : song.parts.filter(part => part.instrumentId === piece[kind].program);
      if (kind !== 'band' && matches.length !== 1) throw new Error(`Expected one ${kind} track in ${piece.slug}`);
      const [solo] = matches;
      const mix = song.parts.map(part => ({
        partId: part.partId, volume: part.midiVolume ?? part.volume ?? 100, muted: false, solo: part.partId === solo?.partId,
      }));
      const audio = await renderScoreWav(song, { soundfont, sampleRate, gain: defaultSoundfont.gain, mix });
      if (audio.warnings.length) throw new Error(audio.warnings.join('\n'));
      const filename = basename(workPartSource(piece, kind));
      const wav = join(scratch, 'take.wav');
      await writeFile(wav, audio.bytes);
      const voice = solo ? `Solo part ${solo.partId}, GM ${solo.instrumentId}.` : 'Full band.';
      // Ease only the first 2 ms and final 3 ms to avoid a click between the two downbeats.
      const filters = `atrim=start_sample=${startFrame}:end_sample=${endFrame},asetpts=PTS-STARTPTS,afade=t=in:ns=88,afade=t=out:ss=${frames - 132}:ns=132`;
      execFileSync('ffmpeg', [
        '-v', 'error', '-nostdin', '-i', wav, '-af', filters, '-c:a', 'flac', '-compression_level', '8', '-frame_size', String(blockSize),
        '-metadata', `artist=${song.artist}`, '-metadata', `title=${song.title} · ${solo?.name ?? 'Band'}`,
        '-metadata', `comment=${voice} ${span} Guitar Pro SHA-256: ${hash}. Soundfont credits: /works/credits.txt`,
        join(scratch, filename),
      ]);
      rendered.push(filename);
      console.info(`${filename}: ${span}`);
    }
  }
  for (const filename of rendered) await rename(join(scratch, filename), join(output, filename));
} finally {
  await vite.close();
  await rm(scratch, { recursive: true, force: true });
}
