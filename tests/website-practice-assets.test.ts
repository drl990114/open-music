import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { importGuitarPro } from '../packages/importers/src/guitar-pro';

const studies = [
  { id: 'guitar', title: 'String Crossing', tempo: 72, programs: [27] },
  { id: 'bass', title: 'The Return', tempo: 80, programs: [33] },
  { id: 'piano', title: 'Passing Light', tempo: 72, programs: [0, 0] },
] as const;

it.each(studies)('opens the $id download in the desktop importer and ties it to its recording', async study => {
  const resource = (extension: string) => new URL(`../apps/website/public/practice/${study.id}.${extension}`, import.meta.url);
  const [scoreBytes, audio] = await Promise.all([readFile(resource('gp')), readFile(resource('mp3'))]);
  const score = await importGuitarPro(scoreBytes);
  expect(score.title).toBe(study.title);
  expect(score.artist).toBe('OpenMusic');
  expect(score.parts.map(part => part.instrumentId)).toEqual(study.programs);
  for (const part of score.parts) {
    expect(part.measures).toHaveLength(8);
    expect(part.automations?.tempo?.[0]?.bpm).toBe(study.tempo);
  }
  expect(audio.subarray(0, 3).toString('ascii')).toBe('ID3');
  expect(audio.includes(createHash('sha256').update(scoreBytes).digest('hex'))).toBe(true);
});
