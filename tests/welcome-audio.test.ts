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

const framesPerBeat = sampleRate * 60 / WELCOME_SCORE_ARRANGEMENT.tempo;
function meanSquare(pcm: ReturnType<typeof samples>, fromBeat: number, toBeat: number) {
  const first = Math.round(framesPerBeat * fromBeat), end = Math.round(framesPerBeat * toBeat);
  let energy = 0;
  for (let frame = first; frame < end; frame++) energy += pcm.at(frame, 0) ** 2 + pcm.at(frame, 1) ** 2;
  return energy / (2 * (end - first));
}

it('keeps the last backbeat of bar 28 audible as the guitars hand off to the bridge', async () => {
  const soundfont = await readFile(join(resolve(import.meta.dirname, '../public'), defaultSoundfont.sf2Url));
  const rendered = await renderScoreWav(phrase(27), { soundfont, sampleRate, gain: defaultSoundfont.gain });
  const pcm = samples(rendered.bytes);
  const precedingBeat = meanSquare(pcm, 2, 3);
  expect(precedingBeat).toBeGreaterThan(0.0001);
  // Probe each eighth through the handoff. A cymbal tail alone used to
  // drop more than 30 dB below beat three just before the new downbeat.
  for (const start of [3, 3.5, 4, 4.5]) {
    expect(meanSquare(pcm, start, start + 0.5)).toBeGreaterThan(precedingBeat / 16);
  }
});

it.each([0, 32])('sounds both bass and kit on the downbeat and sustains the low F♯ at listening entry bar index %i', async start => {
  const soundfont = await readFile(join(resolve(import.meta.dirname, '../public'), defaultSoundfont.sf2Url));
  const song = phrase(start);
  for (const instrument of [34, 1024]) {
    const mix = song.parts.map(part => ({ partId: part.partId, volume: part.volume ?? 100, solo: part.instrumentId === instrument, muted: false }));
    const result = await renderScoreWav(song, { soundfont, sampleRate, mix, gain: defaultSoundfont.gain, tailSeconds: 0 });
    expect(result.warnings).toEqual([]);
    const pcm = samples(result.bytes);
    // Probe the stems separately so a kick cannot hide a missing bass attack, or vice versa.
    for (const downbeat of [0, 4]) {
      expect(meanSquare(pcm, downbeat, downbeat + 0.08)).toBeGreaterThan(0.0001);
    }
    if (instrument === 34) {
      const attack = meanSquare(pcm, 0.05, 0.3);
      expect(meanSquare(pcm, 0.72, 0.96)).toBeGreaterThan(attack / 16);
      if (start === 0) {
        // The second bar used to fall silent late in beat one and on the downstroke of beat four.
        // Compare with a nearby note in the same stem to allow quieter plucks.
        for (const [before, after] of [[4.5, 4.9], [6.7, 7.34]]) {
          const reference = meanSquare(pcm, before, before + 0.15);
          expect(meanSquare(pcm, after, after + 0.09), `bar 2 beat ${after - 3}`)
            .toBeGreaterThan(Math.max(reference / 32, attack / 128));
        }
      }
    }
  }
});

it('renders a contrasting bridge, stronger chorus and untruncated cadence, with measurable bass contribution in the actual recorded mix', async () => {
  const soundfont = new Uint8Array(await readFile(join(resolve(import.meta.dirname, '../public'), defaultSoundfont.sf2Url)));
  const options = { soundfont, sampleRate, gain: defaultSoundfont.gain };
  const energies: Record<string, number> = {};
  let chorusBytes!: Uint8Array;
  for (const [name, start] of [['bridge', 28], ['chorus', 44], ['bassBreak', 32], ['cadence', 58]] as const) {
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

  const song = phrase(44);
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
