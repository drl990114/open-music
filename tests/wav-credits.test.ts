import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { createWavCredits } from '../apps/desktop/src/backend/wav-credits';

const assetRoot = resolve('public');

it('includes the Recorded GM layer licenses and the complete MuseScore copyright notice', async () => {
  const directory = 'soundfont/recorded-gm';
  const { sha256 } = JSON.parse(await readFile(join(assetRoot, directory, 'source.json'), 'utf8'));
  const museScore = await readFile(join(assetRoot, directory, 'licenses/musescore/MuseScore_General_HQ_License.md'), 'utf8');
  const credits = await createWavCredits(assetRoot, {
    tracks: [],
    soundfont: { name: 'Recorded soundfont', sf2Url: `/${directory}/Recorded_GM.sf3`, sha256 },
  });
  expect(credits).toContain(museScore.replace(/\r\n/g, '\n').trim());
  expect(credits).toContain('YDP Concert Grand (bank 0, program 0) — CC-BY-3.0');
  expect(credits).toContain('Muldjord GM Studio (bank 128, program 0) — CC-BY-4.0');
  expect(credits).toContain('https://creativecommons.org/licenses/by/4.0/');
  expect(credits).toContain('retains MuseScore samples as fallback zones');
});

it('includes assigned track banks once per asset even when declared more than once', async () => {
  const { fonts } = JSON.parse(await readFile(join(assetRoot, 'soundfont/freepats/source.json'), 'utf8'));
  const [clean, finger] = fonts.slice(0, 2).map(({ name, path, sha256 }: { name: string; path: string; sha256: string }) => ({ name, sf2Url: `/${path}`, sha256 }));
  const credits = await createWavCredits(assetRoot, { tracks: [], trackSoundfonts: { 2: clean, 4: clean, 6: finger } });
  expect(credits.split(`Soundfont SHA-256: ${clean.sha256}`)).toHaveLength(2);
  expect(credits).toContain(`Soundfont SHA-256: ${finger.sha256}`);
  expect(credits).toContain('Andrea Biasior');
});

it('does not apply bundled licenses to a different digest or missing provenance', async () => {
  const mix = { tracks: [], soundfont: { name: 'Recorded soundfont', sf2Url: '/soundfont/recorded-gm/Recorded_GM.sf3', sha256: 'a'.repeat(64) } };
  const unmatched = await createWavCredits(assetRoot, mix);
  expect(unmatched).toContain('The bundled attribution does not identify this soundfont.');
  expect(unmatched).not.toContain('MuseScore');
  expect(await createWavCredits(join(assetRoot, 'audio'), mix)).toBe(unmatched);
});
