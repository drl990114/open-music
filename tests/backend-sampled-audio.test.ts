import { adoptSnapshotFixture } from './revision-fixture';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { createBackend } from '../apps/desktop/src/backend/index.ts';
import { defaultSoundfont } from '@local-score/player-ui/soundfonts';
import { trackSoundfonts } from '@local-score/player-ui/track-soundfonts';
import recordedBank from '../assets/soundfonts/recorded-gm/manifest.json';
import { scoreFixture } from './score-fixture';

it('exports with the bundled sampled defaults and neutral score volumes without an active player', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openmusic-sampled-export-'));
  const backend = await createBackend({
    dataRoot: join(directory, 'data'), projectsDirectory: join(directory, 'projects'),
    assetRoot: resolve(import.meta.dirname, '../public'), emit: () => {},
    resolveProvider: async () => { throw new Error('No remote model is needed'); },
  });
  try {
    const created = await backend.invoke('projects.create', { title: 'Sampled export', template: 'guitar' });
    const song = scoreFixture();
    song.parts[0].measures = song.parts[0].measures.slice(0, 1);
    song.parts[0].midiVolume = 83;
    const revision = await adoptSnapshotFixture(backend, {
      projectId: created.project.id, baseRevisionId: created.project.currentRevisionId,
      snapshot: { song, editorRevision: 1 },
    });
    const artifact = await backend.invoke('exports.create', { projectId: created.project.id, revisionId: revision.id, format: 'wav' });
    expect(artifact.mix?.soundfont).toMatchObject(defaultSoundfont);
    expect(artifact.mix?.soundfont?.sha256).toBe(recordedBank.sha256);
    expect(artifact.mix?.tracks).toEqual([{ partId: 3, volume: 83, muted: false, solo: false }]);
    expect(artifact.mix?.trackSoundfonts).toEqual({});
    const wav = await readFile(await backend.artifactPath(created.project.id, artifact.id));
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(wav.subarray(44).some(byte => byte !== 0)).toBe(true);
    expect(artifact.warnings).toEqual([]);
    expect(artifact.credits).toMatchObject({ filename: `${artifact.id}.credits.txt`, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    const creditsPath = join(dirname(artifact.path), artifact.credits!.filename);
    const credits = await readFile(creditsPath, 'utf8');
    expect(credits).toContain('YDP Grand Piano');
    expect(credits).toContain('MuldjordKit');
    expect(credits).toContain('https://creativecommons.org/licenses/by/4.0/');
    expect(await backend.artifactInfo(created.project.id, artifact.id)).toMatchObject({
      wav: { credits, bytes: wav.byteLength, sha256: artifact.sha256 },
    });
    await rm(creditsPath);
    await expect(backend.artifactInfo(created.project.id, artifact.id)).rejects.toThrow('音源署名文件完整性校验失败');

    // A failed source must reject promptly and allow a retry with the
    // recorded bank and an explicit per-track sample.
    const request = { projectId: created.project.id, revisionId: revision.id, format: 'wav' as const };
    await expect(backend.invoke('exports.create', {
      ...request, mix: { tracks: artifact.mix!.tracks, soundfont: { ...defaultSoundfont, sf2Url: '/soundfont/unavailable.sf3' } },
    })).rejects.toThrow();
    const bass = trackSoundfonts.find(font => font.soundfont.name === 'FreePats Finger Bass YR')!.soundfont;
    const retried = await backend.invoke<'exports.create'>('exports.create', {
      ...request, mix: { tracks: artifact.mix!.tracks, soundfont: defaultSoundfont, trackSoundfonts: { 3: bass } },
    });
    expect(retried.mix?.soundfont?.sha256).toBe(recordedBank.sha256);
    expect(retried.mix?.trackSoundfonts?.[3]).toMatchObject(bass);
    expect((await backend.artifactInfo(created.project.id, retried.id)).wav?.credits).toContain('/clean-electric-bass.html');
  } finally {
    await backend.close();
    await rm(directory, { recursive: true, force: true });
  }
});
