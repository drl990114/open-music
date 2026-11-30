import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { importGuitarPro } from '@local-score/importers/guitar-pro';
import { exportScore } from '@local-score/score-tools/exporter';
import type { SongDocument } from '@local-score/engine/model';
import { scoreFixture } from './score-fixture';

const utf8 = (text: string) => new TextEncoder().encode(text);
const hex = (value: string) => Uint8Array.from(Buffer.from(value, 'hex'));

interface FixtureText {
  title?: Uint8Array;
  artist?: Uint8Array;
  names?: Uint8Array[];
  section?: Uint8Array;
  text?: Uint8Array;
  notice?: Uint8Array;
}

// Original one-bar test study, written from the GP3/4 layout used by alphaTab's
// Gp3To5Importer. No bytes or musical content are copied from a user's score.
function legacyScore(fields: FixtureText = {}, version: 3 | 4 = 4): Uint8Array {
  const bytes: number[] = [];
  const byte = (value: number) => { bytes.push(value & 255); };
  const int = (value: number) => {
    for (let shift = 0; shift < 32; shift += 8) byte(value >>> shift);
  };
  const raw = (value: Uint8Array) => { bytes.push(...value); };
  const sizedText = (value: Uint8Array = new Uint8Array()) => {
    int(value.length + 1); byte(value.length); raw(value);
  };
  const fixedText = (value: Uint8Array, length: number) => {
    if (value.length > length) throw new Error('Fixture field is too long');
    byte(value.length); raw(value);
    for (let index = value.length; index < length; index++) byte(0);
  };
  const names = fields.names ?? [utf8('Guitar')];
  fixedText(utf8(`FICHIER GUITAR PRO v${version}.00`), 30);
  for (const value of [fields.title, undefined, fields.artist, undefined,
    undefined, undefined, undefined, undefined]) sizedText(value);
  int(fields.notice ? 1 : 0);
  if (fields.notice) sizedText(fields.notice);
  byte(0); // no triplet feel
  if (version === 4) {
    int(0); // no lyrics track
    for (let line = 0; line < 5; line++) { int(1); int(0); }
  }
  int(120); int(0); // tempo, key
  if (version === 4) byte(0);
  for (let channel = 0; channel < 64; channel++) {
    int(24 + channel % 8); byte(12); byte(8);
    for (let index = 0; index < 6; index++) byte(0);
  }
  int(1); int(names.length);
  byte(3 | (fields.section ? 32 : 0)); byte(4); byte(4);
  if (fields.section) { sizedText(fields.section); int(0); }
  for (const [index, name] of names.entries()) {
    byte(0); fixedText(name, 40); int(6);
    for (const tuning of [64, 59, 55, 50, 45, 40, 0]) int(tuning);
    int(1); int(index + 1); int(index + 1); int(24); int(0); int(0);
  }
  for (let index = 0; index < names.length; index++) {
    int(1); byte(fields.text ? 4 : 0); byte(254); // one whole-note beat
    if (fields.text) sizedText(fields.text);
    byte(64); byte(48); byte(1); byte(5); byte(index + 3);
  }
  return Uint8Array.from(bytes);
}

const simplified = {
  title: hex('b3bfb7e7c1b7cfb0'), artist: hex('d4adb4b4c1b7cfb0'),
  names: ['d6f7d2f4bcaacbfb', 'bddad7e0bcaacbfb', 'b5cdd2f4bcaacbfb',
    'b4f2bbf7c0d6c6f7', 'd0fdc2c9'].map(hex),
  section: hex('cae6bbbac0d6b6ce'), text: hex('c7e1c8e1bdf8c8eb'),
  notice: hex('d5e2cac7d2bbb6ced4adb4b4b5c4d2f4c0d6c1b7cfb0a1a3c7e5b3bfb5c4cea2b7e7b4b5b9fdb4b0c7b0a3acbcaacbfbd3ebb5cdd2f4c7e1c7e1baf4d3a6a3acbddad7e0b4d3cae6bbbad6f0bda5b1e4b5c3c3f7c1c1a1a3d1ddd7e0cab1d7a2d2e2d0fdc2c9b5c4c6f0b7fca3acc8c3c3bfd2bbb8f6c0d6bee4b6bcd3d0d7d4c8bbb5c4baf4cefcbacdcda3b6d9a1a3'),
};
const traditional = {
  title: hex('b1e1adb7bd6db2df'), artist: hex('adecb3d0bd6db2df'),
  names: ['a544adb5a64ea54c', 'b860abb5a64ea54c', 'a743adb5a64ea54c',
    'a5b4c0bbbcd6beb9', 'b1dbabdf'].map(hex),
  section: hex('b5cebd77bcd6ac71'), text: hex('bbb4ac58b669a44a'),
};
const western = {
  title: hex('c974756465206492e974e920e0206c61206c756d69e87265'),
  artist: hex('4672616ee76f697320657420416e6472e9'),
  names: ['4775697461726520e96c6563747269717565',
    '426173736520e020636f726465732070696e63e96573'].map(hex),
  section: hex('4de96c6f646965207472e873206ce967e87265'),
  text: hex('456e7472e96520646f7563652065742061e972e965'),
  notice: hex('4365747465207069e863652065737420756e6520e974756465206f726967696e616c6520706f757220677569746172652065742062617373652e204c61206de96c6f646965206ce967e8726520e9766f71756520756e65206c756d69e8726520646f72e96520617072e873206c6120706c7569652e204c6573206d7573696369656e73206a6f75656e7420646f7563656d656e742c20707569732064e976656c6f7070656e74206c65207468e86d65206176656320646573206e75616e6365732076617269e9657320657420756e6520e96e6572676965207472e87320636f6e7472f46ce9652e'),
};

function musicalData(song: SongDocument): unknown {
  return JSON.parse(JSON.stringify(song, (key, value) =>
    ['title', 'artist', 'name', 'text', 'marker', 'warnings'].includes(key)
      ? undefined : value,
  ));
}

function encodingWarnings(song: SongDocument): string[] {
  return (song.warnings ?? []).filter((warning) => warning.includes('文本编码'));
}

describe('legacy Guitar Pro text encodings', () => {
  it('keeps the source package importable in Node without the Vite resolver', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', "const { importGuitarPro } = await import('@local-score/importers/guitar-pro'); process.stdout.write(typeof importGuitarPro);"], { cwd: resolve(import.meta.dirname, '..') });
    expect(stdout).toBe('function');
  });
  it.each([3, 4] as const)('detects GBK metadata, track names and annotations in GP%s without changing notes', async (version) => {
    const bytes = legacyScore(simplified, version);
    const originalBytes = bytes.slice();
    const original = await importGuitarPro(bytes, { encoding: 'utf-8' });
    const song = await importGuitarPro(bytes);
    expect(original.parts[0].name).toContain('\uFFFD');
    expect(song.title).toBe('晨风练习');
    expect(song.artist).toBe('原创练习');
    expect(song.parts.map((part) => part.name)).toEqual([
      '主音吉他', '节奏吉他', '低音吉他', '打击乐器', '旋律',
    ]);
    expect(song.parts[0].measures[0].marker?.text).toBe('舒缓乐段');
    expect(song.parts[0].measures[0].voices[0].beats[0].text?.text).toBe('轻柔进入');
    expect(encodingWarnings(song)).toEqual([expect.stringMatching(/推测为 gb18030/)]);
    expect(musicalData(song)).toEqual(musicalData(original));
    expect(bytes).toEqual(originalBytes);
  });

  it('can recover short, distinct track names without title or body text', async () => {
    const song = await importGuitarPro(legacyScore({ names: simplified.names }),
      { fallbackTitle: '无标题练习' });
    expect(song.title).toBe('无标题练习');
    expect(song.parts.map((part) => part.name)).toEqual([
      '主音吉他', '节奏吉他', '低音吉他', '打击乐器', '旋律',
    ]);
    expect(encodingWarnings(song)).toEqual([expect.stringContaining('推测')]);
  });

  it('distinguishes Big5 from GBK instead of treating every Chinese file as GB18030', async () => {
    const bytes = legacyScore(traditional);
    const song = await importGuitarPro(bytes);
    expect(song.title).toBe('晨風練習');
    expect(song.artist).toBe('原創練習');
    expect(song.parts.map((part) => part.name)).toEqual([
      '主音吉他', '節奏吉他', '低音吉他', '打擊樂器', '旋律',
    ]);
    expect(song.parts[0].measures[0].marker?.text).toBe('舒緩樂段');
    expect(song.parts[0].measures[0].voices[0].beats[0].text?.text).toBe('輕柔進入');
    expect(encodingWarnings(song)).toEqual([expect.stringMatching(/推测为 big5/)]);
    expect(musicalData(song)).toEqual(musicalData(await importGuitarPro(bytes, { encoding: 'utf-8' })));
  });

  it('keeps an ambiguous Western ANSI guess explicit and restores accents and punctuation', async () => {
    const bytes = legacyScore(western);
    // Windows-1252 and ISO-8859-15 score almost identically on this sample.
    // Do not mistake a plausible highest-ranked answer for certainty.
    const undecided = await importGuitarPro(bytes);
    expect(encodingWarnings(undecided)).toEqual([expect.stringContaining('未能可靠识别')]);
    const song = await importGuitarPro(bytes, { encoding: 'windows-1252' });
    expect(song.title).toBe('Étude d’été à la lumière');
    expect(song.artist).toBe('François et André');
    expect(song.parts.map((part) => part.name)).toEqual(['Guitare électrique', 'Basse à cordes pincées']);
    expect(song.parts[0].measures[0].voices[0].beats[0].text?.text).toBe('Entrée douce et aérée');
    expect(encodingWarnings(song)).toEqual([]);
    expect(musicalData(song)).toEqual(musicalData(undecided));
  });

  it('leaves UTF-8 multilingual text and literal replacement characters intact', async () => {
    for (const title of ['晨風 Étude 🎵', 'Literal � character']) {
      const bytes = legacyScore({ title: utf8(title), names: [utf8('吉他 Guitar')] });
      const song = await importGuitarPro(bytes);
      expect(song.title).toBe(title);
      expect(song.parts[0].name).toBe('吉他 Guitar');
      expect(encodingWarnings(song)).toEqual([]);
    }
  });

  it('declines uncertain or mixed encoding guesses and allows an explicit override', async () => {
    const short = legacyScore({ names: [hex('d0fdc2c9')] });
    const uncertain = await importGuitarPro(short);
    expect(encodingWarnings(uncertain)).toEqual([expect.stringContaining('未能可靠识别')]);
    expect((await importGuitarPro(short, { encoding: 'gb18030' })).parts[0].name).toBe('旋律');
    const mixed = legacyScore({ ...simplified, title: utf8('正确的 UTF-8 标题 🎵') });
    const preserved = await importGuitarPro(mixed);
    expect(preserved.title).toBe('正确的 UTF-8 标题 🎵');
    expect(encodingWarnings(preserved)).toEqual([expect.stringContaining('未能可靠识别')]);
    await expect(importGuitarPro(short, { encoding: 'not-a-real-encoding' })).rejects.toThrow();
  });

  it('does not run legacy detection on GP7 Unicode XML', async () => {
    const source = scoreFixture();
    source.title = '晨風 Étude 🎵 �';
    source.artist = 'François';
    source.parts[0].name = '低音吉他';
    const song = await importGuitarPro(exportScore(source, { format: 'gp' }).bytes);
    expect(song.title).toBe(source.title);
    expect(song.artist).toBe(source.artist);
    expect(song.parts[0].name).toBe(source.parts[0].name);
    expect(encodingWarnings(song)).toEqual([]);
  });

  it('uses the supplied fallback only for an empty embedded title', async () => {
    for (const title of ['', '  \t']) {
      expect((await importGuitarPro(legacyScore({ title: utf8(title) }),
        { fallbackTitle: '本地文件名' })).title).toBe('本地文件名');
    }
    expect((await importGuitarPro(legacyScore())).title).toBe('Imported score');
    for (const title of ['Imported score', ' Original title ']) {
      expect((await importGuitarPro(legacyScore({ title: utf8(title) }),
        { fallbackTitle: '本地文件名' })).title).toBe(title);
    }
  });
});
