import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { renderScoreWav } from '@local-score/score-tools/exporter';
import { defaultSoundfont } from '@local-score/player-ui/soundfonts';
import { createWelcomeScore, WELCOME_SCORE_ARRANGEMENT } from '../apps/desktop/src/backend/welcome-score';

const sampleRate = 22050;
const phraseFrames = Math.ceil(2 * 4 * 60 / WELCOME_SCORE_ARRANGEMENT.tempo * sampleRate);
function samples(bytes: Uint8Array) {
  const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    frames: pcm.getUint32(40, true) / 4,
    at: (frame: number, channel: number) => pcm.getInt16(44 + frame * 4 + channel * 2, true) / 32768,
  };
}
function levels(bytes: Uint8Array) {
  const pcm = samples(bytes);
  let peak = 0, energy = 0, endingEnergy = 0;
  for (let frame = 0; frame < pcm.frames; frame++) for (let channel = 0; channel < 2; channel++) {
    const sample = pcm.at(frame, channel);
    peak = Math.max(peak, Math.abs(sample));
    if (frame < phraseFrames) energy += sample ** 2;
    if (frame >= pcm.frames - sampleRate / 10) endingEnergy += sample ** 2;
  }
  return { peak, rms: Math.sqrt(energy / (phraseFrames * 2)), endingRms: Math.sqrt(endingEnergy / (sampleRate / 5)), frames: pcm.frames };
}
function phrase(start: number) {
  const song = createWelcomeScore();
  song.parts.forEach(part => { part.measures = part.measures.slice(start, start + 2); });
  return song;
}

it('renders a contrasting bridge, stronger chorus and untruncated cadence, with measurable bass contribution in the actual recorded mix', async () => {
  const soundfont = new Uint8Array(await readFile(join(resolve(import.meta.dirname, '../public'), defaultSoundfont.sf2Url)));
  const options = { soundfont, sampleRate, gain: defaultSoundfont.gain };
  const energies: Record<string, number> = {};
  let chorusBytes!: Uint8Array;
  for (const [name, start] of [['bridge', 24], ['chorus', 36], ['bassBreak', 28], ['cadence', 46]] as const) {
    const rendered = await renderScoreWav(phrase(start), options);
    const level = levels(rendered.bytes);
    energies[name] = level.rms;
    expect(level.rms, name).toBeGreaterThan(0.001);
    expect(level.peak, name).toBeLessThan(0.95);
    expect(rendered.warnings, name).toEqual([]);
    if (name === 'chorus') chorusBytes = rendered.bytes;
    if (name === 'cadence') {
      expect(level.frames).toBeGreaterThan(phraseFrames + sampleRate / 2);
      expect(level.endingRms).toBeLessThan(0.0001);
    }
  }
  expect(energies.chorus).toBeGreaterThan(energies.bridge * 1.5);

  const song = phrase(36);
  const bassId = song.parts.find(part => part.instrumentId === 34)!.partId;
  const mix = song.parts.map(part => ({ partId: part.partId, volume: part.volume ?? 100, muted: false, solo: false }));
  const bass = await renderScoreWav(song, { ...options, mix: mix.map(track => ({ ...track, solo: track.partId === bassId })) });
  const withoutBass = await renderScoreWav(song, { ...options, mix: mix.map(track => ({ ...track, muted: track.partId === bassId })) });
  const bassLevel = levels(bass.bytes);
  expect(bass.warnings).toEqual([]);
  expect(withoutBass.warnings).toEqual([]);
  expect(bassLevel.rms).toBeGreaterThan(0.005);
  expect(bassLevel.rms).toBeGreaterThan(energies.chorus * 0.2);
  const fullPcm = samples(chorusBytes), mutedPcm = samples(withoutBass.bytes), bassPcm = samples(bass.bytes);
  let differenceEnergy = 0, covariance = 0, bassEnergy = 0;
  for (let frame = 0; frame < phraseFrames; frame++) for (let channel = 0; channel < 2; channel++) {
    const difference = fullPcm.at(frame, channel) - mutedPcm.at(frame, channel);
    const isolated = bassPcm.at(frame, channel);
    differenceEnergy += difference ** 2;
    bassEnergy += isolated ** 2;
    covariance += difference * isolated;
  }
  // This verifies a substantial bass signal in the rendered mix and checks
  // that the subtraction resembles that bass, rather than synthesis noise.
  // It is not a perceptual masking or human-listening acceptance test.
  expect(Math.sqrt(differenceEnergy / (phraseFrames * 2))).toBeGreaterThan(energies.chorus * 0.15);
  expect(covariance / Math.sqrt(differenceEnergy * bassEnergy)).toBeGreaterThan(0.85);
});
