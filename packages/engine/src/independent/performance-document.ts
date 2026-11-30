import { applyPatches, enablePatches, type Patch } from "immer";
import type { SongDocument } from "../model/score.ts";
enablePatches();
export interface PerformanceDocumentUpdate {
  session: number;
  revision: number;
  baseRevision?: number;
  song?: SongDocument;
  patches?: readonly Patch[];
}
/** The Worker accepts a contiguous patch chain or requests an authoritative snapshot. */
export class PerformanceDocumentReplica {
  song?: SongDocument;
  session = -1;
  revision = -1;
  apply(update: PerformanceDocumentUpdate): boolean {
    if (update.song) {
      if (
        update.session < this.session ||
        (update.session === this.session && update.revision < this.revision)
      )
        return false;
      this.song = update.song;
      this.session = update.session;
      this.revision = update.revision;
      return true;
    }
    if (
      !this.song ||
      update.session !== this.session ||
      update.baseRevision !== this.revision ||
      update.revision < this.revision
    )
      return false;
    try {
      this.song = applyPatches(this.song, update.patches ?? []);
      this.revision = update.revision;
      return true;
    } catch {
      return false;
    }
  }
}
