import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { bundledSoundfont, prepareSoundfont } from './prepare-soundfonts.mjs';
import { engraveDemo } from './generate-website-score-excerpts.mjs';
import { WELCOME_SCORE_TITLE } from '@local-score/engine/welcome-score-info';

const root = join(import.meta.dirname, '..');
const website = join(root, 'apps/website');
const basename = 'daybreak-drive';
const windowCount = 88;
const sampleRate = 8000;
const channels = 2;
const bytesPerSample = 2;

function readEnvelope(mp3Path) {
  const samples = execFileSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-i', mp3Path,
    '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', String(channels), '-ar', String(sampleRate), 'pipe:1',
  ], { maxBuffer: 16 * 1024 * 1024 });
  const frames = samples.length / (channels * bytesPerSample);
  if (!Number.isInteger(frames) || frames < windowCount) throw new Error('试听音频无效');

  const rms = Array.from({ length: windowCount }, (_, index) => {
    const start = Math.floor(index * frames / windowCount) * channels;
    const end = Math.floor((index + 1) * frames / windowCount) * channels;
    let total = 0;
    for (let sample = start; sample < end; sample++) {
      const amplitude = samples.readInt16LE(sample * bytesPerSample);
      total += amplitude * amplitude;
    }
    return Math.sqrt(total / (end - start));
  });
  const peak = Math.max(...rms);
  if (peak === 0) throw new Error('试听音频完全静音');

  return {
    duration: Number((frames / sampleRate).toFixed(3)),
    envelope: rms.map(amplitude => Math.round(amplitude / peak * 100)),
  };
}

await prepareSoundfont(bundledSoundfont);

// Load the same TypeScript runtime as the desktop app without a production build.
const vite = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  ssr: { noExternal: [/^@local-score\//] },
});
let temporary;
let backend;

try {
  const [{ createBackend }, { atomicFile, hashBytes }, { WELCOME_SCORE_ARRANGEMENT }, { importGuitarPro }, { exportScore }] = await Promise.all([
    vite.ssrLoadModule('/apps/desktop/src/backend/index.ts'),
    vite.ssrLoadModule('/apps/desktop/src/backend/store.ts'),
    vite.ssrLoadModule('/apps/desktop/src/backend/welcome-score.ts'),
    vite.ssrLoadModule('/packages/importers/src/guitar-pro.ts'),
    vite.ssrLoadModule('/packages/score-tools/src/exporter.ts'),
  ]);
  temporary = await mkdtemp(join(tmpdir(), 'openmusic-website-demo-'));
  backend = await createBackend({
    assetRoot: join(root, 'public'),
    dataRoot: join(temporary, 'workspace'),
    projectsDirectory: join(temporary, 'projects'),
    emit() {},
    async resolveProvider() { throw new Error('导出内置示范曲无需模型'); },
  });
  const detail = await backend.invoke('projects.welcome', undefined);
  const revision = detail?.revisions.find(item => item.id === detail.project.currentRevisionId);
  if (!revision) throw new Error('无法取得桌面端内置示范曲');

  const selection = { projectId: detail.project.id, revisionId: revision.id };
  const { title, parts } = revision.song;
  if (title !== WELCOME_SCORE_TITLE) throw new Error('桌面示范曲的标题与官网资源不一致');
  const { bytes: gpBytes } = exportScore(revision.song, { format: 'gp' });
  const imported = await importGuitarPro(gpBytes);
  const { tempo, measures, arrangementModel } = WELCOME_SCORE_ARRANGEMENT;
  if (imported.title !== title || imported.parts.length !== parts.length
    || imported.parts.some(part => part.measures.length !== measures)) {
    throw new Error('Guitar Pro 回读结果与示范曲不一致');
  }

  const wav = await backend.invoke('exports.create', { ...selection, format: 'wav' });
  if (wav.warnings?.length) throw new Error(wav.warnings.join('\n'));
  const recordedBank = JSON.parse(await readFile(bundledSoundfont.manifestPath, 'utf8'));
  if (wav.mix?.soundfont?.sha256 !== recordedBank.sha256 || Object.keys(wav.mix?.trackSoundfonts ?? {}).length) {
    throw new Error('默认试听音源已变化，请核对官网试听的音源署名后再更新。');
  }
  const mp3Path = join(temporary, `${basename}.mp3`);
  execFileSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-i', wav.path, '-c:a', 'libmp3lame', '-q:a', '2',
    '-metadata', `title=${title}`, '-metadata', 'artist=OpenMusic',
    '-metadata', `comment=GP SHA-256 ${hashBytes(gpBytes)}. Source credits: ${basename}-credits.txt, distributed with the OpenMusic website.`,
    mp3Path,
  ], { stdio: 'inherit' });

  const audio = readEnvelope(mp3Path);
  const mp3Bytes = await readFile(mp3Path);
  const audioSha256Prefix = hashBytes(mp3Bytes).slice(0, 16);
  const metadata = { measures, tracks: parts.length, tempo, arrangementModel, audioSha256Prefix, ...audio };
  const bass = engraveDemo(gpBytes);
  const outputs = [
    [join(website, 'public/audio', `${basename}.mp3`), mp3Bytes],
    [join(website, 'public/scores', `${basename}.gp`), gpBytes],
    [join(website, 'public/scores', `${basename}-bass.svg`), bass.svg],
    [join(website, 'src/lib/demo-score.json'), bass.map],
    [join(website, 'src/lib/demo-audio.json'), `${JSON.stringify(metadata, null, 2)}\n`],
  ];
  for (const [path, bytes] of outputs) {
    await atomicFile(path, bytes);
    await chmod(path, 0o644);
  }
  console.info(`${title}: ${parts.length} tracks × ${measures} bars, ${audio.duration}s MP3, ${windowCount} waveform bars.`);
} finally {
  try {
    await backend?.close();
  } finally {
    try { await vite.close(); }
    finally { if (temporary) await rm(temporary, { recursive: true, force: true }); }
  }
}
