export type Fraction = [number, number];
/** Fraction operands may be temporary arrays. Published input/output is a pair. */
export type FractionInput = readonly number[];
export type Signature = Fraction;
export type Clef = string;
export type StemDirection = 'upward' | 'downward';
export interface TextLabel {
  text: string;
  width?: number;
}
export interface PitchSpelling {
  step: string;
  octave: number;
  accidental?: string | null;
}
/** Legacy GP harmonic payload retained by the input normalization algorithm. */
export interface LegacyHarmonic {
  type: string;
  note?: string;
  shift: number;
  fret: number;
}
export interface BendPoint {
  position: number;
  tone: number;
  precisePosition?: number;
}
export interface Bend {
  extend?: boolean;
  tone: number;
  points: BendPoint[];
}
export interface KeySignature {
  accidentalCount: number;
  mode: string;
  transposeAs?: string;
  clef?: Clef;
}
export interface Tempo {
  bpm: number;
  type: number;
  position?: number;
  measure?: number;
  linear?: boolean;
  visible?: boolean;
  dotted?: boolean;
  text?: string;
  ramp?: 'rit' | 'accel';
  duration?: number;
}
export interface Chord {
  name?: string;
  text: string | TextLabel;
  frets?: (number | null)[];
  fingers?: number[];
  firstFret?: number;
  show?: boolean;
  width?: number;
  aiDetected?: boolean;
  aiConfidence?: number;
}
export interface Stroke {
  direction?: string;
  duration: number;
  shift: number;
}
export interface RawNote {
  fret?: number;
  string?: number;
  rest?: boolean;
  tie?: boolean;
  velocity?: string | number;
  hp?: boolean;
  dead?: boolean;
  ghost?: boolean;
  staccato?: boolean;
  palmMute?: boolean;
  letRing?: boolean;
  bend?: Bend;
  harmonic?: string;
  harmonicFret?: number;
  slide?: string;
  leftHandVibrato?: string;
  accentuated?: number | string;
  pickScrape?: string;
  tremolo?: Fraction;
  shift?: number;
  vibrato?: boolean;
  wideVibrato?: boolean;
  trill?: {
    auxiliaryFret: number;
    speed: number;
    duration?: Fraction;
  };
}
export interface RawBeat {
  type: number;
  duration: Fraction;
  notes: RawNote[];
  upStroke?: number | null;
  downStroke?: number | null;
  positionInLyrics?: number;
  harmonic?: string;
  slashNotation?: boolean;
  wahwah?: string;
  hasRasgueado?: boolean;
  rest?: boolean;
  dotted?: boolean;
  dots?: number;
  tuplet?: number;
  tupletStart?: boolean;
  tupletStop?: boolean;
  text?: TextLabel;
  velocity?: string;
  beamStart?: boolean;
  beamStop?: boolean;
  palmMute?: boolean;
  letRing?: boolean;
  graceNote?: 'onBeat' | 'beforeBeat';
  gradualVelocity?: string;
  pickStroke?: string;
  tremolo?: Fraction;
  tremoloBar?: Bend;
  vibratoWithTremoloBar?: string;
  chord?: Chord;
  brushStroke?: Stroke;
  arpeggio?: Stroke;
  slapping?: boolean;
  popping?: boolean;
  tapping?: boolean;
  deadSlapped?: boolean;
  golpe?: string | boolean;
  fermata?: FermataAutomation;
  sustainPedal?: string;
}
export interface RawVoice {
  beats: RawBeat[];
  rest?: boolean;
}
export interface RawMeasure {
  voices: RawVoice[];
  signature?: Signature;
  repeat?: number;
  repeatStart?: boolean;
  alternateEnding?: number[];
  marker?: TextLabel;
  rest?: boolean;
  keySignature?: KeySignature;
  doubleBarline?: boolean;
  clef?: Clef;
  tripletFeel?: string;
}
export interface FermataAutomation {
  type?: string;
  measure: number;
  position: number;
  length: number;
  duration?: number;
}
export interface Sound {
  instrumentId: number;
  label?: string;
}
export interface SoundAutomation {
  measure: number;
  position: number;
  soundId: number;
}
export interface TrackAutomations {
  trackSoundAutomations?: SoundAutomation[];
}
export interface Automations {
  tempo?: Tempo[];
  tempos?: Tempo[];
  fermata?: FermataAutomation[];
  gradualTempo?: boolean;
}
export interface RawPart {
  partId: number;
  name: string;
  instrumentId: number;
  instrument?: string;
  measures: RawMeasure[];
  tuning?: number[];
  strings: number;
  frets?: number;
  automations?: Automations;
  songId?: number;
  revisionId?: number;
  version?: number;
  /** Host MIDI volume, unlike the original score's normalized `volume` field. */
  midiVolume?: number;
  /** Optional dedicated channel (0–15, drums: 9) for authored tracks whose
   * notes share pitch controls. Omit to retain legacy per-string allocation. */
  midiChannel?: number;
  newLyrics?: {
    text: string;
    offset?: number;
  }[];
  withLyrics?: boolean;
  volume?: number;
  balance?: number;
  capo?: number;
  capoPartial?: {
    fret: number;
    strings: number[];
  };
  transpose?: {
    chromatic?: number;
    octave?: number;
  };
  sounds?: Sound[];
  trackAutomations?: TrackAutomations;
  clef?: Clef;
  anacrusis?: boolean;
  tuningFlat?: boolean;
  grandStaffGroup?: number;
}
export interface SongDocument {
  title: string;
  artist: string;
  songId: number;
  revisionId: number;
  defaultTrack: number;
  parts: RawPart[];
  /** Preserve the original source marker in existing score revisions. */
  source: string;
  warnings?: string[];
}
