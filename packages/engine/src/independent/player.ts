import { TypedEvents } from "../events.ts";
import { ScoreDocumentSession, documentHash, type ChangeSet } from "../document.ts";
import type { SongDocument } from "../model/score.ts";
import { resolveSoundfont, validateTrackSoundfont } from "../runtime/assets.ts";
import type { PlayerAssets } from "../runtime/assets.ts";
import type {
  PlayerEvents,
  PlayerOptions,
  PlayerState,
  ScorePlayer,
  ScorePlayerConfiguration,
  ScoreContextSelection,
  ScoreLoadRecovery,
} from "../sdk-types.ts";
import { IndependentAudioPlayer } from "./audio.ts";
import { visibleTrackIds } from "./visible-tracks.ts";
import {
  IndependentNotationView,
  type IndependentNotationConfiguration,
  type SelectionFocus,
} from "./notation.ts";

export interface IndependentPlayerAdapters {
  audio(assets: PlayerAssets): IndependentAudioPlayer;
  notation(
    configuration: IndependentNotationConfiguration,
  ): IndependentNotationView;
}

/** Each session owns one document, one notation projection and one performance
 * pipeline. A rendering failure never rolls back a committed document. */
export function createIndependentScorePlayer(
  configuration: ScorePlayerConfiguration,
  adapters: IndependentPlayerAdapters = {
    audio: (assets) => new IndependentAudioPlayer(assets),
    notation: (options) => new IndependentNotationView(options),
  },
): ScorePlayer {
  const { container, scrollContainer = container } = configuration;
  const baseUrl = container.ownerDocument.baseURI;
  const assets = independentAssets(configuration.assets, baseUrl);
  let theme = configuration.theme ?? "light";
  if (!["light", "dark"].includes(theme)) throw new Error("主题无效");
  const events = new TypedEvents<PlayerEvents>();
  const audio = adapters.audio(assets);
  let editor: ScoreDocumentSession | undefined;
  let contextSelection: ScoreContextSelection | undefined;
  let selectionSequence = 0;
  let pendingContextReveal: { selection: ScoreContextSelection; reveal: true | SelectionFocus } | undefined;
  let session = 0;
  let sourceIdentity: PlayerState["sourceIdentity"];
  let trackId = -1;
  let scoreView: "full" | "track" = "track";
  let fullTrackIds: number[] = [];
  let scale = 1;
  let notation: "tab" | "std" = "tab";
  let follow = true;
  let phase: PlayerState["phase"] = "empty";
  let errorMessage = "";
  let layoutFailure: string | undefined;
  let lineCount = 0;
  let diagnostics: NonNullable<PlayerState["diagnostics"]> = [];
  let disposed = false;
  let rendering: AbortController | undefined;
  let renderSequence = 0;
  let configurationSequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let width = 0;
  const listeners = new AbortController();
  const alive = () => {
    if (disposed) throw new Error("播放器已销毁");
  };
  const getState = (): PlayerState => ({
    sourceIdentity: sourceIdentity && { ...sourceIdentity },
    documentIdentity: editor?.identitySnapshot,
    editor: editor?.state,
    contextSelection: contextSelection && { ...contextSelection },
    diagnostics,
    song: editor?.song,
    theme,
    phase: disposed ? "destroyed" : audio.playing ? "playing" : phase,
    status:
      phase === "error"
        ? errorMessage
        : diagnostics.length
          ? diagnostics.map((item) => item.message).join("；")
          : audio.status,
    trackId,
    scoreView,
    visibleTrackIds: Object.freeze(editor ? scoreView === "full" ? [...fullTrackIds] : [trackId] : []),
    scale,
    notation,
    follow,
    lineCount,
    cursor: audio.cursor,
    duration: audio.duration,
    playing: audio.playing,
    starting: audio.starting,
    speed: audio.speed,
    scoreSpeed: audio.scoreSpeed,
    speedIsLoopOnly: audio.speedIsLoopOnly,
    metronome: audio.metronome,
    countIn: audio.countIn,
    mix: audio.mix.map((track) => ({ ...track })),
    position: { ...audio.position },
    outputLevel: audio.outputLevel,
    soundfont: audio.soundfont,
    trackSoundfonts: audio.trackSoundfonts,
  });
  const update = () => {
    if (!disposed) events.emit("state", getState());
  };
  const report = (value: unknown) => {
    const error = value instanceof Error ? value : new Error(String(value));
    if (!disposed && error.name !== "AbortError") {
      phase = "error";
      errorMessage = error.message;
      events.emit("error", error);
      update();
    }
    return error;
  };
  const view = adapters.notation({
    container,
    scrollContainer,
    theme,
    fontUrl: assets.fontUrl,
    createWorker: assets.createNotationWorker,
    contextSelection: configuration.contextSelection !== false && !configuration.readOnly,
    onContextSelection: updateContextSelection,
    onSeek: (selection) => {
      const part = editor?.song.parts.find((part) => part.partId === selection.partId);
      const timingPart = scoreView === "full" && part && !part.measures[selection.measure]
        ? editor?.song.parts.find((part) => part.measures[selection.measure])
        : undefined;
      void player.seek(audio.timeAt(timingPart
        ? { ...selection, partId: timingPart.partId, voice: 0, beat: 0 }
        : selection)).catch(() => {});
    },
    onError: (error) => {
      layoutFailure = error.message;
      report(error);
    },
  });
  const resolveCursor = (cursorTrack: number) => {
    const song = editor?.song;
    const part = scoreView === "full" ? song?.parts.find(part => part.partId === cursorTrack) : undefined;
    const longest = part && song?.parts.reduce((longest, candidate) =>
      candidate.measures.length > longest.measures.length ? candidate : longest,
    );
    const positionAt = (milliseconds: number) => {
      const selection = audio.positionAt(milliseconds, cursorTrack);
      if (!part || !longest || longest.measures.length <= part.measures.length) return selection;
      const timeline = audio.positionAt(milliseconds, longest.partId);
      // alphaTab pads shorter parts with display-only empty bars. Anchor the
      // playhead to those bars after this part's last source measure as well.
      return timeline && timeline.measure >= part.measures.length
        ? { ...timeline, partId: cursorTrack, voice: 0, beat: 0, string: 0 }
        : selection;
    };
    const { loopStart, loopEnd } = audio.position;
    return {
      cursorTrack, song, scoreView, loopStart, loopEnd, positionAt,
      loop: loopEnd > loopStart ? { start: positionAt(loopStart), end: positionAt(loopEnd) } : undefined,
    };
  };
  let cursor: ReturnType<typeof resolveCursor> | undefined;
  const position = (tick = false) => {
    if (disposed) return;
    const cursorTrack = scoreView === "full" ? fullTrackIds[0] ?? trackId : trackId;
    // Only continuous ticks reuse endpoints. A state or layout notification
    // can replace the timeline even if the loop times did not change.
    if (!tick || !cursor || cursor.cursorTrack !== cursorTrack ||
        cursor.song !== editor?.song || cursor.scoreView !== scoreView ||
        cursor.loopStart !== audio.position.loopStart || cursor.loopEnd !== audio.position.loopEnd)
      cursor = resolveCursor(cursorTrack);
    view.moveCursor(
      cursor.positionAt(audio.cursor),
      audio.playing && follow,
      cursor.loop,
    );
    events.emit("position", {
      milliseconds: audio.cursor,
      duration: audio.duration,
      outputLevel: audio.outputLevel,
    });
  };
  audio.addEventListener(
    "change",
    () => {
      update();
      position();
    },
    { signal: listeners.signal },
  );
  audio.addEventListener("position", () => position(true), { signal: listeners.signal });
  audio.addEventListener(
    "error",
    (event) => report((event as CustomEvent<Error>).detail),
    { signal: listeners.signal },
  );
  const draw = async (changes?: ChangeSet): Promise<void> => {
    if (!editor || disposed) return;
    rendering?.abort();
    const request = (rendering = new AbortController());
    const sequence = ++renderSequence;
    const current = editor;
    try {
      const result = await view.render(current.song, trackId, {
        scale,
        notation,
        scoreView,
        visibleTrackIds: fullTrackIds,
        session: current.id,
        revision: current.revision,
        changes,
        firstChangedMeasure: changes?.fromMeasure,
        signal: request.signal,
      });
      if (sequence !== renderSequence || disposed || editor !== current) return;
      lineCount = result.lineCount;
      diagnostics = Object.freeze(
        result.diagnostics.map((item) => Object.freeze({ ...item })),
      );
      if (phase === "error" && errorMessage === layoutFailure) phase = "ready";
      layoutFailure = undefined;
      view.setContextSelection(contextSelection);
      position();
      if (pendingContextReveal && pendingContextReveal.selection === contextSelection) {
        view.setContextSelection(contextSelection, pendingContextReveal.reveal);
        pendingContextReveal = undefined;
      }
    } catch (error) {
      if (sequence !== renderSequence || disposed || request.signal.aborted)
        return;
      const failure = report(error);
      layoutFailure = failure.message;
      throw failure;
    } finally {
      if (sequence === renderSequence) {
        rendering = undefined;
        update();
      }
    }
  };
  const resize =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver((entries) => {
          const next = Math.round(
            entries[0]?.contentRect.width ?? container.clientWidth,
          );
          if (next === width) return;
          width = next;
          clearTimeout(timer);
          timer = setTimeout(() => {
            void draw().catch(() => {});
          }, 180);
        });
  resize?.observe(container);
  const focusVisibleTrack = () => {
    if (editor && !fullTrackIds.includes(trackId)) {
      trackId = fullTrackIds[0];
      editor.select({ ...editor.selection, partId: trackId });
    }
  };
  const loadDocument = async (song: SongDocument, recovery?: ScoreLoadRecovery, preserve = false) => {
      alive();
      // Validate/clone before disturbing the currently usable session.
      if (recovery?.documentRevision !== undefined && (!Number.isSafeInteger(recovery.documentRevision) || recovery.documentRevision < 0)) throw new Error("曲谱版本无效");
      const next = new ScoreDocumentSession(song, session + 1, {
        identity: recovery?.documentIdentity,
        selection: recovery?.selection,
      });
      next.revision = recovery?.documentRevision ?? 0;
      const identity = recovery?.sourceIdentity ?? (preserve ? sourceIdentity : undefined) ?? {
        key: "open-music.editor.v2." + documentHash(next.song),
      };
      if (
        !identity.key.startsWith("open-music.editor.v2.") ||
        identity.key.length > 1024
      )
        throw new Error("恢复来源标识无效");
      const retained = preserve && !!editor;
      const allTracks = visibleTrackIds(next.song);
      const initialView = retained ? undefined : recovery?.trackView;
      const preferredTrack = retained ? trackId : initialView?.scoreView === "track" ? initialView.trackId : undefined;
      const visible = retained
        ? allTracks.filter(id => fullTrackIds.includes(id))
        : initialView?.scoreView === "full" ? visibleTrackIds(next.song, initialView.visibleTrackIds) : allTracks;
      // setSong pauses the previous transport synchronously, then installs
      // the new mix before awaiting compilation. Publish the new editor only
      // after that reset, so subscribers never see a different song's mix.
      const loadingSong = retained ? undefined : audio.setSong(next.song);
      if (retained) audio.pause();
      rendering?.abort();
      editor = next;
      session++;
      trackId = preferredTrack !== undefined && allTracks.includes(preferredTrack) ? preferredTrack : next.selection.partId;
      next.select({ ...next.selection, partId: trackId });
      if (!retained) scoreView = initialView?.scoreView ?? (next.song.parts.length > 1 ? "full" : "track");
      fullTrackIds = visible.length ? visible : allTracks;
      sourceIdentity = identity;
      lineCount = 0;
      diagnostics = [];
      layoutFailure = undefined;
      phase = "loading";
      contextSelection = undefined;
      pendingContextReveal = undefined;
      view.setContextSelection(undefined);
      events.emit("selection", undefined);
      update();
      const results = await Promise.allSettled([
        (loadingSong ?? audio.updateSong(next.song, { session: next.id })).then(async () => {
          if (editor !== next || disposed) return;
          await audio.selectTrack(trackId, scoreView !== "full");
          // Recompile the new timeline without opening/resuming audio; this also
          // clamps the retained cursor and loop when a candidate is shorter.
          if (retained && editor === next && !disposed) await audio.synchronizeTimeline();
        }),
        draw(),
      ]);
      if (editor !== next || disposed) return;
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw report(failed.reason);
      phase = "ready";
      update();
  };
  function validateContextSelection(selection: ScoreContextSelection) {
    const part = editor?.song.parts.find(part => part.partId === selection.partId);
    if (!part || !Number.isInteger(selection.startMeasure) || !Number.isInteger(selection.endMeasure) ||
      selection.startMeasure < 0 || selection.endMeasure < selection.startMeasure || selection.endMeasure >= part.measures.length)
      throw new Error("请选择有效的小节范围");
  }
  function updateContextSelection(selection?: ScoreContextSelection, reveal: true | SelectionFocus = true) {
    alive();
    if (selection) validateContextSelection(selection);
    selectionSequence++;
    const changed = contextSelection?.partId !== selection?.partId || contextSelection?.startMeasure !== selection?.startMeasure || contextSelection?.endMeasure !== selection?.endMeasure;
    if (changed) contextSelection = selection && { ...selection };
    const hidden = contextSelection && (scoreView === "track"
      ? trackId !== contextSelection.partId
      : !fullTrackIds.includes(contextSelection.partId));
    if (contextSelection && (hidden || rendering)) {
      // Reveal against the completed layout, after its playback cursor update.
      pendingContextReveal = { selection: contextSelection, reveal };
      if (hidden) {
        if (scoreView === "track") {
          // Locating context changes notation only, preserving the current mix.
          trackId = contextSelection.partId;
          if (editor) editor.select({ ...editor.selection, partId: trackId });
          void draw().catch(() => {});
        }
        else void player.configure({ visibleTrackIds: [...fullTrackIds, contextSelection.partId] }).catch(() => {});
      }
    } else {
      pendingContextReveal = undefined;
      view.setContextSelection(contextSelection, reveal);
    }
    if (changed) {
      events.emit("selection", contextSelection && { ...contextSelection });
    }
    if (changed || hidden) update();
  }
  const player: ScorePlayer = {
    getState,
    on: events.on.bind(events),
    setContextSelection: selection => updateContextSelection(selection),
    getContextSelectionLoop() {
      if (!contextSelection || phase === "loading") return undefined;
      return audio.measureLoop(contextSelection.startMeasure, contextSelection.endMeasure);
    },
    async playContextSelectionLoop(selection, ...args) {
      alive();
      const target = selection ? { ...selection } : contextSelection;
      if (!target || phase === "loading")
        throw new Error("请先选择要循环试听的小节");
      if (selection) validateContextSelection(target);
      const current = editor;
      const request = ++selectionSequence;
      await audio.playMeasureLoop(target.startMeasure, target.endMeasure, ...args);
      // Revealing can change the visible tracks. Wait for audio, then respect any
      // newer selection or document change made while it was preparing.
      if (selection && !disposed && editor === current && request === selectionSequence)
        updateContextSelection(target);
    },
    async restoreContextSelectionLoop(progress, resume) {
      alive();
      if (!contextSelection || phase === "loading")
        throw new Error("请先选择要循环试听的小节");
      selectionSequence++;
      await audio.restoreMeasureLoop(contextSelection.startMeasure, contextSelection.endMeasure, progress, resume);
    },
    load: (song, recovery) => loadDocument(song, recovery),
    replaceDocument: (song, recovery) => loadDocument(song, recovery, true),
    async selectTrack(id) {
      alive();
      if (!editor?.song.parts.some((part) => part.partId === id))
        throw report(new Error("音轨不存在"));
      selectionSequence++;
      trackId = id;
      scoreView = "track";
      editor.select({ ...editor.selection, partId: id });
      update();
      await Promise.all([audio.selectTrack(id), draw()]);
    },
    async seek(milliseconds) {
      alive();
      try {
        await audio.seek(milliseconds);
        position();
      } catch (error) {
        throw report(error);
      }
    },
    async play() {
      alive();
      try {
        await audio.play();
      } catch (error) {
        throw report(error);
      }
    },
    pause() {
      alive();
      selectionSequence++;
      audio.pause();
    },
    async prepareAudio() {
      alive();
      await audio.prepareAudio();
    },
    async releaseAudio() {
      alive();
      selectionSequence++;
      await audio.releaseAudio();
    },
    async configure(options: PlayerOptions) {
      alive();
      const request = ++configurationSequence;
      const current = editor;
      if (
        options.theme !== undefined &&
        !["light", "dark"].includes(options.theme)
      )
        throw report(new Error("主题无效"));
      if (
        options.scale !== undefined &&
        (!Number.isFinite(options.scale) || options.scale <= 0)
      )
        throw report(new Error("缩放比例无效"));
      if (
        options.notation !== undefined &&
        !["tab", "std"].includes(options.notation)
      )
        throw report(new Error("记谱方式无效"));
      if (options.scoreView !== undefined && !["full", "track"].includes(options.scoreView))
        throw report(new Error("曲谱视图无效"));
      let nextFullTrackIds = fullTrackIds;
      if (options.visibleTrackIds !== undefined) {
        try {
          if (!editor) throw new Error("曲谱尚未载入");
          nextFullTrackIds = visibleTrackIds(editor.song, options.visibleTrackIds);
        } catch (error) {
          throw report(error);
        }
      }
      const {
        scoreView: nextScoreView,
        visibleTrackIds: _visibleTrackIds,
        theme: nextTheme,
        scale: nextScale,
        notation: nextNotation,
        follow: nextFollow,
        ...playback
      } = options;
      if (playback.soundfont)
        playback.soundfont = resolveSoundfont(playback.soundfont, baseUrl);
      if (playback.trackSoundfonts)
        playback.trackSoundfonts = Object.fromEntries(
          Object.entries(playback.trackSoundfonts).map(([id, font]) => {
            validateTrackSoundfont(font);
            if (!editor?.song.parts.some((part) => part.partId === Number(id)))
              throw new Error("音轨不存在");
            return [id, { ...font, ...resolveSoundfont(font, baseUrl) }];
          }),
        );
      const layout =
        (nextScale !== undefined && nextScale !== scale) ||
        (nextNotation !== undefined && nextNotation !== notation) ||
        (nextScoreView !== undefined && nextScoreView !== scoreView) ||
        ((nextScoreView ?? scoreView) === "full" &&
          (fullTrackIds.length !== nextFullTrackIds.length ||
            fullTrackIds.some((id, index) => id !== nextFullTrackIds[index])));
      // Apply synchronous presentation state before yielding; later calls own
      // their values even when an earlier audio preparation is still running.
      const viewChanged = nextScoreView !== undefined && nextScoreView !== scoreView;
      if (viewChanged || options.visibleTrackIds !== undefined || playback.loop !== undefined) selectionSequence++;
      fullTrackIds = nextFullTrackIds;
      if (viewChanged && nextScoreView === "track") focusVisibleTrack();
      scoreView = nextScoreView ?? scoreView;
      theme = nextTheme ?? theme;
      scale = nextScale ?? scale;
      notation = nextNotation ?? notation;
      follow = nextFollow ?? follow;
      if (nextFollow !== undefined) position();
      view.setTheme(theme);
      update();
      try {
        await Promise.all([
          viewChanged && editor ? audio.selectTrack(trackId, scoreView !== "full") : undefined,
          Object.keys(playback).length ? audio.configure(playback) : undefined,
          layout ? draw() : undefined,
        ]);
      } catch (error) {
        if (
          !disposed &&
          request === configurationSequence &&
          current === editor
        )
          throw report(error);
      }
    },
    async destroy() {
      if (disposed) return;
      disposed = true;
      rendering?.abort();
      clearTimeout(timer);
      resize?.disconnect();
      listeners.abort();
      view.destroy();
      await audio.destroy();
      events.emit("state", getState());
      events.clear();
    },
  };
  return player;
}

function independentAssets(
  assets: PlayerAssets,
  baseUrl: string,
): PlayerAssets {
  if (
    !assets.playbackWorklet?.trim() ||
    assets.samples?.counts.length !== 8 ||
    assets.samples.counts.some((url) => !url?.trim())
  )
    throw new Error("预备拍需要八个采样文件及播放 Worklet");
  if (
    assets.soundfontCacheBytes !== undefined &&
    (!Number.isFinite(assets.soundfontCacheBytes) ||
      assets.soundfontCacheBytes < 0)
  )
    throw new Error("音源缓存预算无效");
  return {
    ...assets,
    soundfont: resolveSoundfont(assets.soundfont, baseUrl),
    fontUrl: new URL(assets.fontUrl ?? "/assets/Bravura.woff2", baseUrl).href,
    playbackWorklet: new URL(assets.playbackWorklet, baseUrl).href,
    samples: {
      counts: assets.samples.counts.map((url) => new URL(url, baseUrl).href),
    },
  };
}
