import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { MixSettings } from '../shared/contracts';

type Soundfont = NonNullable<MixSettings['soundfont']>;

interface RecordedBank {
  name: string;
  sha256: string;
  sources: Array<{
    name: string;
    license: string;
    sourcePage: string;
    selections?: Array<{ bank: number; program: number }>;
  }>;
}

interface FreePatsBank {
  name: string;
  version: string;
  path: string;
  sha256: string;
  source: string;
  readme: string;
}

const recordedDirectory = 'soundfont/recorded-gm';
const freePatsDirectory = 'soundfont/freepats';
const cc0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
const licenseUrls: Record<string, string> = {
  'CC0-1.0': cc0,
  'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

async function readText(assetRoot: string, path: string) {
  return (await readFile(join(assetRoot, path), 'utf8')).replace(/\r\n/g, '\n').trim();
}

async function readManifest<T>(assetRoot: string, directory: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readText(assetRoot, `${directory}/source.json`)) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function recordedCredits(assetRoot: string, sha256: string) {
  const source = await readManifest<RecordedBank>(assetRoot, recordedDirectory);
  if (source?.sha256 !== sha256) return;

  const [museScore, piano, drums] = await Promise.all([
    readText(assetRoot, `${recordedDirectory}/licenses/musescore/MuseScore_General_HQ_License.md`),
    readText(assetRoot, `${recordedDirectory}/licenses/piano/YDP-GrandPiano-20160804.txt`),
    readText(assetRoot, `${recordedDirectory}/licenses/drums/README.txt`),
  ]);
  const sources = source.sources.flatMap(({ name, license, sourcePage, selections }) => {
    const presets = selections?.map(({ bank, program }) => `bank ${bank}, program ${program}`).join(' / ');
    const nameAndPreset = presets ? `${name} (${presets})` : name;
    return [`${nameAndPreset} — ${license}`, sourcePage, ...(licenseUrls[license] ? [licenseUrls[license]] : [])];
  });
  return [
    source.name,
    `Soundfont SHA-256: ${source.sha256}`,
    'OpenMusic selects instrument zones, remaps the specialist presets to General MIDI and retains MuseScore samples as fallback zones. Selected samples were gain-adjusted and encoded as Vorbis for SF3. The published bank also updates display metadata. The score renderer mixes the samples into this recording.',
    '',
    ...sources,
    '',
    'MuseScore General HQ and Fluid R3 copyright and license',
    museScore,
    '',
    'YDP Grand Piano source and attribution',
    piano,
    '',
    'MuldjordKit source and attribution',
    drums,
  ].join('\n');
}

async function freePatsCredits(assetRoot: string, soundfont: Soundfont) {
  const source = await readManifest<{ fonts: FreePatsBank[] }>(assetRoot, freePatsDirectory);
  const bank = source?.fonts.find((item) => `/${item.path}` === soundfont.sf2Url && item.sha256 === soundfont.sha256);
  if (!bank) return;

  return [
    `${bank.name} (${bank.version}) — CC0 1.0`,
    `Soundfont SHA-256: ${bank.sha256}`,
    bank.source,
    cc0,
    '',
    await readText(assetRoot, join(freePatsDirectory, posix.basename(bank.readme))),
  ].join('\n');
}

async function bankCredits(assetRoot: string, soundfont: Soundfont) {
  const path = soundfont.sf2Url;
  let credits: string | undefined;
  if (soundfont.sha256 && path === `/${recordedDirectory}/Recorded_GM.sf3`) {
    credits = await recordedCredits(assetRoot, soundfont.sha256);
  } else if (soundfont.sha256 && path.startsWith(`/${freePatsDirectory}/`)) {
    credits = await freePatsCredits(assetRoot, soundfont);
  }
  if (credits) return credits;

  const name = posix.basename(path.replace(/\\/g, '/')).replace(/[\r\n]/g, ' ');
  return [
    `Soundfont: ${name}`,
    ...(soundfont.sha256 ? [`Soundfont SHA-256: ${soundfont.sha256}`] : []),
    'The bundled attribution does not identify this soundfont. Refer to its source for copyright and license information.',
  ].join('\n');
}

export async function createWavCredits(assetRoot: string, mix: MixSettings): Promise<string> {
  const selected = [mix.soundfont, ...Object.values(mix.trackSoundfonts ?? {})];
  const soundfonts = new Map<string, Soundfont>();
  for (const soundfont of selected) {
    if (soundfont) soundfonts.set(`${soundfont.sf2Url}:${soundfont.sha256 ?? ''}`, soundfont);
  }
  const sections = await Promise.all([...soundfonts.values()].map((soundfont) => bankCredits(assetRoot, soundfont)));
  return [
    'OpenMusic WAV soundfont credits',
    'These credits cover the soundfonts selected for this render. The score and mix determine which samples are audible.',
    '',
    sections.join('\n\n'),
    '',
  ].join('\n');
}
