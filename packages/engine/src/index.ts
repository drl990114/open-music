export { createIndependentScorePlayer as createScorePlayer } from "./independent/player.ts";
export { ScoreDocumentSession } from "./document.ts";
export type {
  ScoreTheme,
  ScorePlayer,
  ScoreContextSelection,
  ScorePlayerConfiguration,
  PlayerOptions,
  PlayerState,
  PlayerEvents,
  ScoreLoadRecovery,
} from "./sdk-types.ts";
export type { PlayerAssets } from "./runtime/assets.ts";
export { validateIdentity as validateDocumentIdentity } from "./core/identity.ts";
export {
  selectedBeat,
  selectedNote,
  isPitchedPart,
  noteInputMaximum,
  quarterNoteBpm,
  signatureAt,
  durationValue,
  documentHash,
} from "./document.ts";
export type {
  EditCommand,
  DocumentState,
  ScoreSelection,
  DocumentIdentity,
} from "./document.ts";
export type {
  Soundfont,
  TrackSoundfont,
  TrackSoundfonts,
} from "./runtime/protocol.ts";
export type { TrackMix } from "./sdk-types.ts";
export type {
  SongDocument,
  RawPart,
  RawMeasure,
  RawVoice,
  RawBeat,
  RawNote,
} from "./model/score.ts";
