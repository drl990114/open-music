import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import nextConfig from '../apps/website/next.config';
import score from '../apps/website/src/lib/workflow-score.json';
import { workflowExcerptSource, workflowScore } from '../apps/website/src/lib/workflow-score';

const rate = 44100;
const bytesPerFrame = 4;
const dataStart = 44;
const frames = workflowScore.duration * rate;
const beatLength = 60 / workflowScore.tempo * rate;
const versions = ['original', 'candidate'] as const;
function readVersion(version: typeof versions[number]) {
  return readFileSync(new URL(`../apps/website/public${workflowScore.sources[version]}`, import.meta.url));
}
const original = readVersion('original');
const candidate = readVersion('candidate');

function left(wav: Buffer, frame: number) {
  return wav.readInt16LE(dataStart + frame * bytesPerFrame);
}

// Measure the fundamental of the actual removed audio with a single-bin DFT.
// The window begins after the pick transient and ends before the release.
function differenceEnergy(midi: number, start: number) {
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  let real = 0, imaginary = 0;
  for (let i = 0; i < 8192; i += 2) {
    const value = left(original, start + i) - left(candidate, start + i);
    const phase = 2 * Math.PI * frequency * i / rate;
    real += value * Math.cos(phase);
    imaginary += value * Math.sin(phase);
  }
  return real ** 2 + imaginary ** 2;
}

describe('Night Drive score and published comparison audio', () => {
  it('shows the original staff pitches and replaces exactly four quarter notes in the selected bars', () => {
    expect(workflowScore).toMatchObject({ tempo: 96, beatUnit: 4, beatsPerBar: 4, beats: 16, duration: 10, selection: { start: 2.5, end: 7.5 } });
    expect(workflowScore.bars.map(bar => bar.before)).toEqual([[2, 4, 3, 5], [4, 2, 1, 3], [2, 4, 5, 3], [1, 2, 4, 3]]);
    expect(workflowScore.bars.map(bar => bar.after)).toEqual([[2, 4, 3, 5], [4, null, 1, null], [2, null, 5, null], [1, 2, 4, 3]]);
    for (const bar of workflowScore.bars) expect(bar.bassMidi).toHaveLength(4);
  });

  it.each(versions)('contains equal-length stereo PCM, matching source credits and continuous loop seams for %s', version => {
    const wav = version === 'original' ? original : candidate;
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
    expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(rate);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(frames * bytesPerFrame);
    const tags = wav.toString('utf8', dataStart + frames * bytesPerFrame);
    expect(tags).toContain(`Night Drive (${version})`);
    expect(tags).toContain(createHash('sha256').update(JSON.stringify(score)).digest('hex'));
    for (const [start, end] of [[0, workflowScore.duration], [workflowScore.selection.start, workflowScore.selection.end]] as const) {
      expect(wav.readUInt32LE(dataStart + start * rate * bytesPerFrame)).toBe(0);
      expect(wav.readUInt32LE(dataStart + (end * rate - 1) * bytesPerFrame)).toBe(0);
    }
  });

  it('matches every untouched PCM frame and removes the notated pitches only on the four resting beats', () => {
    const notes = workflowScore.bars.flatMap(bar => bar.original);
    const candidateNotes = workflowScore.bars.flatMap(bar => bar.candidate);
    for (const [beat, pitch] of notes.entries()) {
      const start = Math.round(beat * beatLength);
      const end = Math.round((beat + 1) * beatLength);
      const from = dataStart + start * bytesPerFrame;
      const to = dataStart + end * bytesPerFrame;
      if (candidateNotes[beat] !== null) {
        expect(original.subarray(from, to).equals(candidate.subarray(from, to))).toBe(true);
        continue;
      }
      const center = differenceEnergy(pitch, start + 2000);
      const neighbours = [pitch - 1, pitch + 1].map(midi => differenceEnergy(midi, start + 2000));
      expect(center).toBeGreaterThan(16 * Math.max(...neighbours));
    }
  });

  it.each(versions)('publishes only the selected PCM frames in the lossless %s loop', version => {
    const loop = readFileSync(new URL(`../apps/website/public${workflowExcerptSource(version)}`, import.meta.url));
    expect(loop.toString('ascii', 0, 4)).toBe('fLaC');
    // FLAC STREAMINFO packs rate, channels, sample precision and frame count into eight bytes.
    expect(loop[4]! & 0x7f).toBe(0);
    expect(loop.readUIntBE(5, 3)).toBe(34);
    const stream = loop.readBigUInt64BE(18);
    expect(Number(stream >> 44n)).toBe(rate);
    expect(Number((stream >> 41n) & 7n) + 1).toBe(2);
    expect(Number((stream >> 36n) & 31n) + 1).toBe(16);
    const { start, end } = workflowScore.selection;
    expect(Number(stream & 0xfffffffffn)).toBe((end - start) * rate);
    expect((end - start) * rate % loop.readUInt16BE(10)).toBe(0);
    const full = version === 'original' ? original : candidate;
    const pcm = full.subarray(dataStart + start * rate * bytesPerFrame, dataStart + end * rate * bytesPerFrame);
    expect(loop.subarray(26, 42)).toEqual(createHash('md5').update(pcm).digest());
    expect(loop.includes(`Night Drive (${version})`)).toBe(true);
    expect(loop.includes(createHash('sha256').update(JSON.stringify(score)).digest('hex'))).toBe(true);
  });

  it.each(versions)('serves the direct %s excerpt with the registered FLAC media type', async version => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://example.com${workflowExcerptSource(version)}`, nextConfig,
    });
    expect(response.headers.get('content-type')).toBe('audio/flac');
  });
});
