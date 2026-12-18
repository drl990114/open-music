import { applyPatches, enablePatches, type Patch } from "immer";
import { model, NotationElement, rendering, Settings } from "@coderline/alphatab/core";
import type { ScoreSelection } from "../document.ts";
import type { SongDocument } from "../model/score.ts";
import { visibleTrackIds } from "./visible-tracks.ts";
import {
  projectSong,
  type ProjectionDiagnostic,
  type ScoreProjection,
} from "./projection.ts";

export interface NotationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface NotationFragment extends NotationRect {
  id: string;
  firstMeasure: number;
  lastMeasure: number;
}
export interface NotationBeatGeometry {
  selection: ScoreSelection;
  bounds: NotationRect;
  staff: NotationRect;
  /** Present in full-score layouts so the playhead spans every instrument. */
  system?: NotationRect;
  x: number;
  notes: { selection: ScoreSelection; bounds: NotationRect }[];
}
export interface NotationLayout {
  revision: number;
  width: number;
  height: number;
  /** Base size in CSS pixels. The SVG already scales each music symbol for zoom. */
  musicFontSize: number;
  lineCount: number;
  fragments: NotationFragment[];
  beats: NotationBeatGeometry[];
  diagnostics: ProjectionDiagnostic[];
}
export interface NotationRenderRequest {
  song?: SongDocument;
  session?: string | number;
  baseRevision?: number;
  patches?: readonly Patch[];
  revision: number;
  partId: number;
  scoreView?: "full" | "track";
  visibleTrackIds?: readonly number[];
  width: number;
  scale: number;
  notation: "tab" | "std";
  firstChangedMeasure?: number;
}
const rect = (bounds: rendering.Bounds): NotationRect => ({
  x: bounds.x,
  y: bounds.y,
  width: bounds.w,
  height: bounds.h,
});

/** Only alphaTab's public renderer/model APIs are used. Kept outside the view so
 * the same adapter runs in a module Worker and in deterministic unit tests. */
export class IndependentNotationRenderer {
  private readonly settings = new Settings();
  private readonly renderer: rendering.ScoreRenderer;
  private projection?: ScoreProjection;
  private song?: SongDocument;
  private session?: string | number;
  private revision = -1;
  private current?: NotationLayout;
  private partId?: number;
  private fullScore = false;
  private visibleParts = "";
  private separatedFullScore = false;
  private kind?: "tab" | "std";
  private fragments: NotationFragment[] = [];
  private generated = new Map<string, string>();
  private renderingError?: Error;
  private readonly separatedParts = new Set<number>();
  constructor() {
    enablePatches();
    this.settings.core.engine = "svg";
    this.settings.core.enableLazyLoading = true;
    this.settings.core.includeNoteBounds = true;
    this.settings.display.barCountPerPartial = 1;
    for (const element of [
      NotationElement.ScoreTitle,
      NotationElement.ScoreArtist,
      NotationElement.TrackNames,
    ])
      this.settings.notation.elements.set(element, false);
    this.settings.display.padding = [16, 16, 16, 16];
    this.renderer = new rendering.ScoreRenderer(this.settings);
    this.renderer.partialLayoutFinished.on((event) => {
      this.fragments.push({
        id: event.id,
        x: event.x,
        y: event.y,
        width: event.width,
        height: event.height,
        firstMeasure: event.firstMasterBarIndex,
        lastMeasure: event.lastMasterBarIndex,
      });
    });
    this.renderer.partialRenderFinished.on((event) => {
      if (typeof event.renderResult === "string")
        this.generated.set(event.id, event.renderResult);
    });
    this.renderer.error.on((error) => {
      this.renderingError = error;
    });
  }
  render(input: NotationRenderRequest): NotationLayout {
    const session = input.session ?? 0;
    const sameSession = this.session === session;
    let song = input.song ?? this.song;
    if (!input.song && input.patches) {
      if (!song || !sameSession || this.revision !== input.baseRevision)
        throw new Error("NOTATION_SNAPSHOT_REQUIRED");
      song = applyPatches(song, [...input.patches]);
    } else if (!input.song && (!sameSession || this.revision !== input.revision)) {
      throw new Error("NOTATION_SNAPSHOT_REQUIRED");
    }
    if (!song) throw new Error("排版文档尚未载入");
    const fullScore = input.scoreView === "full";
    const partIds = visibleTrackIds(song, fullScore ? input.visibleTrackIds : [input.partId]);
    const visibleParts = partIds.join(",");
    const partId = fullScore ? partIds[0] : input.partId;
    if (input.song && !sameSession) {
      this.separatedParts.clear();
      this.separatedFullScore = false;
    }
    const project = (song: SongDocument) =>
      projectSong(song, {
        partIds,
        forDisplay: true,
        separateVoiceStaves: fullScore
          ? this.separatedFullScore
          : input.notation === "std" && this.separatedParts.has(input.partId),
      });
    if (
      input.song || input.patches || this.visibleParts !== visibleParts ||
      this.kind !== input.notation || this.fullScore !== fullScore
    )
      this.projection = project(song);
    this.song = song;
    this.session = session;
    this.revision = input.revision;
    let projection = this.projection;
    if (!projection) throw new Error("排版文档尚未载入");
    let track = projection.trackByPart.get(partId);
    if (!track) throw new Error("音轨不存在");
    let sameTrack =
      sameSession &&
      this.partId === partId &&
      this.visibleParts === visibleParts &&
      this.kind === input.notation &&
      this.fullScore === fullScore;
    this.partId = partId;
    this.visibleParts = visibleParts;
    this.kind = input.notation;
    this.fullScore = fullScore;
    this.settings.notation.elements.set(NotationElement.TrackNames, fullScore);
    const configureStaves = () => {
      if (fullScore) {
        const stylesheet = projection!.score.stylesheet;
        stylesheet.singleTrackTrackNamePolicy = model.TrackNamePolicy.AllSystems;
        stylesheet.multiTrackTrackNamePolicy = model.TrackNamePolicy.AllSystems;
        stylesheet.firstSystemTrackNameMode = model.TrackNameMode.ShortName;
        stylesheet.otherSystemsTrackNameMode = model.TrackNameMode.ShortName;
        stylesheet.firstSystemTrackNameOrientation = model.TrackNameOrientation.Horizontal;
        stylesheet.otherSystemsTrackNameOrientation = model.TrackNameOrientation.Horizontal;
        const labels = projection!.score.tracks.map((part) => {
          // This disposable display abbreviation leaves the complete track name
          // and editable song intact, including bilingual instrument names.
          const name = part.name.trim().split(/\s+[·|/]\s+/)[0];
          const characters = Array.from(name);
          return characters.slice(0, 16).join("") + (characters.length > 16 ? "…" : "");
        });
        for (const [index, part] of projection!.score.tracks.entries())
          part.shortName = labels.filter((label) => label === labels[index]).length > 1
            ? `${labels[index]} ${index + 1}`
            : labels[index];
      }
      const tracks = fullScore ? projection!.score.tracks : [track!];
      for (const renderedTrack of tracks)
        for (const staff of renderedTrack.staves) {
          staff.showTablature =
            !fullScore &&
            input.notation === "tab" &&
            !staff.isPercussion &&
            staff.tuning.length > 1;
          staff.showStandardNotation = !staff.showTablature;
        }
    };
    configureStaves();
    this.settings.display.scale = input.scale;
    this.renderer.updateSettings(this.settings);
    this.renderer.width = input.width;
    const previousFragments = this.fragments;
    this.fragments = [];
    this.generated.clear();
    this.renderingError = undefined;
    const render = () => {
      const indexes = fullScore
        ? projection!.score.tracks.map((part) => part.index)
        : [track!.index];
      this.renderer.renderScore(projection!.score, indexes, {
        reuseViewport: sameTrack,
        firstChangedMasterBar: sameTrack
          ? input.firstChangedMeasure
          : undefined,
      });
      if (this.renderingError) throw this.renderingError;
    };
    try {
      render();
    } catch (error) {
      // alphaTab 1.8.4 can fail when four overlapping voices share noteheads.
      // Retry only this identified upstream failure, using public model staves.
      // Other layout errors retain their original failure and stack.
      if (
        !(error instanceof TypeError) ||
        !error.stack?.includes("_canShareNoteHead") ||
        (!fullScore && input.notation !== "std") ||
        (fullScore ? this.separatedFullScore : this.separatedParts.has(input.partId)) ||
        !this.song
      )
        throw error;
      if (fullScore) this.separatedFullScore = true;
      else this.separatedParts.add(input.partId);
      projection = this.projection = project(this.song);
      track = projection.trackByPart.get(partId)!;
      configureStaves();
      this.fragments = [];
      this.generated.clear();
      this.renderingError = undefined;
      sameTrack = false;
      render();
    }
    const lookup = this.renderer.boundsLookup;
    if (!lookup) throw new Error("排版没有返回坐标");
    // Incremental alphaTab renders may emit only the changed suffix. Retain the
    // older prefix's lazy rendering handles while the renderer keeps them alive.
    if (
      sameTrack &&
      input.firstChangedMeasure !== undefined &&
      input.firstChangedMeasure > 0
    ) {
      const firstY = Math.min(...this.fragments.map((fragment) => fragment.y));
      this.fragments.unshift(
        ...previousFragments.filter(
          (fragment) => fragment.y + fragment.height <= firstY,
        ),
      );
    }
    const beats: NotationBeatGeometry[] = [];
    // Incremental alphaTab bounds may retain Track objects from the previous
    // projection. Track indexes stay stable while the visible subset is equal.
    const sourceParts = partIds.map((id) => song.parts.find((source) => source.partId === id)!);
    for (const system of lookup.staffSystems)
      for (const master of system.bars)
        for (const bar of master.bars) {
          for (const beat of bar.beats) {
            const sourcePart = sourceParts[beat.beat.voice.bar.staff.track.index];
            const selection = projection.sourceByBeat.get(beat.beat.id) ??
              (fullScore && !sourcePart.measures[beat.beat.voice.bar.index] ? {
                partId: sourcePart.partId,
                measure: beat.beat.voice.bar.index,
                voice: beat.beat.voice.index,
                beat: beat.beat.index,
                string: 0,
              } : undefined);
            if (!selection) continue;
            beats.push({
              selection,
              bounds: rect(beat.realBounds),
              staff: rect(
                (fullScore || projection.trackByPart.get(selection.partId)!.staves.length > 1)
                  ? bar.realBounds
                  : master.lineAlignedBounds,
              ),
              ...(fullScore ? { system: rect(master.lineAlignedBounds) } : {}),
              x: beat.onNotesX,
              notes: (beat.notes ?? []).flatMap((note) => {
                const source = projection.sourceByNote.get(note.note.id);
                return source
                  ? [{ selection: source, bounds: rect(note.noteHeadBounds) }]
                  : [];
              }),
            });
          }
        }
    this.current = {
      revision: input.revision,
      width: input.width,
      height: Math.max(0, ...this.fragments.map((f) => f.y + f.height)),
      musicFontSize: this.settings.display.resources.engravingSettings.musicFontSize,
      lineCount: lookup.staffSystems.length,
      fragments: this.fragments,
      beats,
      diagnostics: projection.diagnostics,
    };
    return this.current;
  }
  fragment(id: string, revision: number): string | undefined {
    if (
      this.current?.revision !== revision ||
      !this.fragments.some((f) => f.id === id)
    )
      return undefined;
    this.renderer.renderResult(id);
    const svg = this.generated.get(id);
    this.generated.delete(id);
    return svg;
  }
  destroy() {
    this.renderer.destroy();
    this.generated.clear();
    this.current = undefined;
    this.projection = undefined;
    this.song = undefined;
  }
}
