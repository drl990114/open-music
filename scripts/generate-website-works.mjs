// Refresh the Guitar Pro recordings and downloadable scores for the website collection.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exporter, importer, Settings } from '@coderline/alphatab/core';
import { createServer } from 'vite';
import { bundledSoundfont, prepareSoundfont } from './prepare-soundfonts.mjs';
import { scoreWorks } from '../apps/website/src/lib/works.ts';

const root = join(import.meta.dirname, '..');
const output = join(root, 'apps/website/public/works');
await prepareSoundfont(bundledSoundfont);
const server = await createServer({
  root, appType: 'custom', configFile: false,
  server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true }, ssr: { noExternal: [/^@local-score\//] },
});
const temporary = await mkdtemp(join(tmpdir(), 'openmusic-collection-'));
try {
  const [{ importGuitarPro }, { renderScoreWav }, { defaultSoundfont }, { createWavCredits }, bank] = await Promise.all([
    server.ssrLoadModule('/packages/importers/src/guitar-pro.ts'),
    server.ssrLoadModule('/packages/score-tools/src/exporter.ts'),
    server.ssrLoadModule('/packages/player-ui/src/soundfonts.ts'),
    server.ssrLoadModule('/apps/desktop/src/backend/wav-credits.ts'),
    readFile(bundledSoundfont.outputPath),
  ]);
  const sha256 = createHash('sha256').update(bank).digest('hex');
  await mkdir(output, { recursive: true });
  for (const { slug, notes, cueSeconds: excerptStart } of scoreWorks) {
    const settings = new Settings();
    const source = await readFile(join(root, 'public/sample', slug, slug + '.gp'));
    const score = importer.ScoreLoader.loadScoreFromBytes(source, settings);
    let gp = source;
    if (score.title !== notes['zh-CN'].title) {
      score.title = notes['zh-CN'].title;
      gp = new exporter.Gp7Exporter().export(score, settings);
    }
    const song = await importGuitarPro(gp);
    const mix = song.parts.map(part => ({ partId: part.partId, volume: part.midiVolume ?? part.volume ?? 100, muted: false, solo: false }));
    const wav = await renderScoreWav(song, { soundfont: bank, gain: defaultSoundfont.gain, sampleRate: 44100, mix });
    if (wav.warnings.length) throw new Error(wav.warnings.join('\n'));
    const wavPath = join(temporary, slug + '.wav');
    await writeFile(wavPath, wav.bytes);
    const scoreHash = createHash('sha256').update(gp).digest('hex');
    execFileSync('ffmpeg', [
      '-v', 'error', '-nostdin', '-i', wavPath, '-c:a', 'libmp3lame', '-q:a', '3',
      '-metadata', `title=${song.title}`, '-metadata', 'artist=OpenMusic',
      '-metadata', `comment=Guitar Pro SHA-256: ${scoreHash}. Soundfont credits: /works/credits.txt`,
      '-y', join(output, slug + '.mp3'),
    ]);
    execFileSync('ffmpeg', [
      '-v', 'error', '-nostdin', '-ss', String(excerptStart), '-i', wavPath, '-t', '12',
      '-af', 'afade=t=in:d=0.015,afade=t=out:st=11.8:d=0.2', '-c:a', 'libmp3lame', '-q:a', '3',
      '-metadata', `title=${song.title}`, '-metadata', `comment=Excerpt at ${excerptStart}s. Guitar Pro SHA-256: ${scoreHash}`,
      '-y', join(output, slug + '-excerpt.mp3'),
    ]);
    await writeFile(join(output, slug + '.gp'), gp);
    console.info(`${slug}: ${song.parts.length} parts, ${song.parts[0].measures.length} bars`);
  }
  const credits = await createWavCredits(join(root, 'public'), { tracks: [], soundfont: { ...defaultSoundfont, sha256 } });
  const titles = scoreWorks.map(work => work.notes.en.title).join(' / ');
  await writeFile(join(output, 'credits.txt'), `OpenMusic · ${titles}\n\nThe full recording and listening excerpt are MP3. The two-bar score study is FLAC. These recordings were rendered from the accompanying Guitar Pro score.\n\n${credits}`);
} finally {
  await server.close();
  await rm(temporary, { recursive: true, force: true });
}
