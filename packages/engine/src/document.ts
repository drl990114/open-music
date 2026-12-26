/** Public compatibility facade over the independent transaction-based score core. */
export { ScoreDocumentSession, durationValue } from "./core/session.ts";
export {
  selectedBeat,
  selectedNote,
  signatureAt,
  clampSelection,
  selectedNoteIndex,
  isPitchedPart,
  noteInputMaximum,
  quarterNoteBpm,
} from "./core/selection.ts";
export { documentHash } from "./core/fingerprint.ts";
export { drumString } from "./core/percussion.ts";
export { passageDynamics } from "./core/dynamics.ts";
export type {
  ScoreSelection,
  EditCommand,
  DocumentState,
  ChangeSet,
  DocumentIdentity,
  ScoreDocument,
  SelectionIds,
} from "./core/types.ts";
