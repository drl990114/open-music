import { type ChangeSet, type ScoreSelection } from "../document.ts";
import type { SongDocument } from "../model/score.ts";
import type { ScoreContextSelection, ScoreTheme } from "../sdk-types.ts";
import { PlaybackScroll } from "../core/playback-scroll.ts";
import { contextSelectionRects, measureStaves, nearestMeasure } from "./notation-measures.ts";
import type {
  IndependentNotationRenderer,
  NotationLayout,
  NotationBeatGeometry,
  NotationRenderRequest,
} from "./notation-renderer.ts";
export { contextSelectionRects };

export interface SelectionFocus { measure: number }

export interface IndependentNotationConfiguration {
  container: HTMLElement;
  scrollContainer?: HTMLElement;
  theme?: ScoreTheme;
  fontUrl?: string;
  contextSelection?: boolean;
  onContextSelection?(selection: ScoreContextSelection | undefined, focus?: SelectionFocus): void;
  onSeek(selection: ScoreSelection): void;
  onError?(error: Error): void;
  createWorker?: () => Worker;
}
export interface IndependentRenderOptions {
  scoreView?: "full" | "track";
  visibleTrackIds?: readonly number[];
  scale: number;
  notation: "tab" | "std";
  revision: number;
  session?: string | number;
  changes?: ChangeSet;
  signal?: AbortSignal;
  firstChangedMeasure?: number;
}
export interface IndependentNotationLoop {
  start?: ScoreSelection;
  end?: ScoreSelection;
}
const key = (s: ScoreSelection) =>
  `${s.partId}/${s.measure}/${s.voice}/${s.beat}`;
const loadedFonts = new WeakMap<Document, Map<string, Promise<void>>>();
function ensureFont(document: Document, url: string): Promise<void> {
  if (typeof FontFace === "undefined" || !document.fonts)
    return Promise.resolve();
  let fonts = loadedFonts.get(document);
  if (!fonts) {
    fonts = new Map();
    loadedFonts.set(document, fonts);
  }
  const existing = fonts.get(url);
  if (existing) return existing;
  const source = `url(${JSON.stringify(url)})`;
  // Keep adjacent mp/mf markings legible without changing note spacing or playback.
  // Both faces share the same file. Only the SMuFL dynamics block uses the smaller face.
  const dynamics = { unicodeRange: "U+E520-E53F", sizeAdjust: "72%" };
  const ready = Promise.all([
    new FontFace("alphaTab", source).load(),
    new FontFace("OpenMusicDynamics", source, dynamics).load(),
  ])
    .then((faces) => {
      for (const face of faces) document.fonts.add(face);
    })
    .catch((error) => {
      fonts!.delete(url);
      throw error;
    });
  fonts.set(url, ready);
  return ready;
}
const aborted = () => new DOMException("排版已取消", "AbortError");
interface Slot {
  id: string;
  element: HTMLDivElement;
  visible: boolean;
  mounted: boolean;
  requested: boolean;
}
interface FragmentRow {
  slot: Slot;
  top: number;
  bottom: number;
  maxBottom: number;
}
interface SelectionDrag {
  pointerId: number;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  anchor: ScoreSelection;
  active: boolean;
  previous?: ScoreContextSelection;
  previousAnchor?: number;
  previousFocus?: number;
}
interface Job {
  song: SongDocument;
  partId: number;
  options: IndependentRenderOptions;
  sequence: number;
  resolve(value: {
    lineCount: number;
    diagnostics: NotationLayout["diagnostics"];
  }): void;
  reject(error: unknown): void;
}

/** Viewport DOM contains only visible notation fragments plus selected/playing
 * fragments. Timeline ownership remains with the player, never with rendering. */
export class IndependentNotationView {
  readonly shadow: ShadowRoot;
  private body: HTMLDivElement;
  private selectionOverlay: HTMLDivElement;
  private playhead: HTMLDivElement;
  private loopStart: HTMLDivElement;
  private loopEnd: HTMLDivElement;
  private loop?: IndependentNotationLoop;
  private config: IndependentNotationConfiguration;
  private viewport: HTMLElement;
  private playbackScroll: PlaybackScroll;
  private observer?: IntersectionObserver;
  private worker?: Worker;
  private workerListeners?: AbortController;
  private direct?: IndependentNotationRenderer;
  private pending = new Map<
    number,
    {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private rpcId = 0;
  private sequence = 0;
  private running = false;
  private queued?: Job;
  private disposed = false;
  private sentSong?: SongDocument;
  private sentSession?: string | number;
  private sentRevision = -1;
  private patchSession?: string | number;
  private patches = new Map<number, ChangeSet>();
  private song?: SongDocument;
  private layout?: NotationLayout;
  private slots = new Map<string, Slot>();
  private rows: FragmentRow[] = [];
  private retained = new Set<Slot>();
  private markers = new Map<HTMLElement, NotationBeatGeometry>();
  private geometry = new Map<string, NotationBeatGeometry>();
  private selection?: ScoreContextSelection;
  private paintedContext?: { layout: NotationLayout | undefined; key: string };
  private selectionAnchor?: number;
  private selectionFocus?: number;
  private drag?: SelectionDrag;
  private suppressClick = false;
  private scrollFrame?: number;

  private cursor?: ScoreSelection;
  constructor(config: IndependentNotationConfiguration) {
    this.config = config;
    this.viewport = config.scrollContainer ?? config.container;
    this.shadow =
      config.container.shadowRoot ??
      config.container.attachShadow({ mode: "open" });
    if (this.shadow.childNodes.length) throw new Error("谱面容器已被占用");
    this.playbackScroll = new PlaybackScroll(this.viewport);
    const style = document.createElement("style");
    const fontUrl = JSON.stringify(config.fontUrl ?? "/assets/Bravura.woff2");
    style.textContent = `
      @font-face{font-family:alphaTab;src:url(${fontUrl}) format('woff2');font-display:block}
      .at{font:normal var(--music-font-size)/1 OpenMusicDynamics,alphaTab;text-transform:none}
      .at-surface-svg text{dominant-baseline:alphabetic;white-space:pre}
      .independent-score{position:relative;min-width:280px;color:var(--score-ink,#242626);outline:none}
      .independent-score:focus-visible{outline:2px solid var(--score-accent,var(--color-accent,#d09b49));outline-offset:-2px}
      .independent-score[data-selectable=true]{user-select:none;touch-action:pan-y}
      .independent-score[data-selecting=true]{cursor:crosshair;touch-action:none}
      .independent-score[data-theme=dark] .score-fragment{filter:invert(1) hue-rotate(180deg)}
      .score-fragment{position:absolute;left:0;overflow:visible}
      .score-fragment svg{display:block;overflow:visible}
      .score-selection{position:absolute;inset:0;pointer-events:none;z-index:2}
      .score-context-range{position:absolute;border-top:2px solid var(--score-accent,var(--color-accent,#d09b49));background:color-mix(in srgb,var(--score-accent,var(--color-accent,#d09b49)) 14%,transparent);border-radius:0 0 4px 4px;box-sizing:border-box}
      .score-playhead{position:absolute;pointer-events:none;z-index:3;display:none;width:2px;background:var(--score-playback-accent,var(--color-accent,#d09b49))}
      .score-loop{position:absolute;display:none;pointer-events:none;box-sizing:border-box;z-index:3;width:2px;border-top:6px solid currentColor;background:currentColor;color:var(--score-playback-accent,var(--color-accent,#d09b49))}
      .score-loop-end{border-top:0;border-bottom:6px solid currentColor}
    `;
    this.body = document.createElement("div");
    this.body.className = "independent-score";
    this.body.dataset.selectable = String(config.contextSelection !== false);
    this.body.tabIndex = 0;
    this.body.setAttribute("role", "region");
    this.body.setAttribute("aria-label", config.contextSelection === false ? "曲谱预览" : "曲谱；拖动选择小节，Shift 加方向键扩展选区，Escape 清除");
    this.selectionOverlay = document.createElement("div");
    this.selectionOverlay.className = "score-selection";
    this.selectionOverlay.dataset.contextSelection = "";
    this.playhead = document.createElement("div");
    this.playhead.className = "score-playhead";
    this.playhead.dataset.cursor = "";
    this.loopStart = document.createElement("div");
    this.loopStart.className = "score-loop score-loop-start";
    this.loopStart.dataset.loopStart = "";
    this.loopEnd = document.createElement("div");
    this.loopEnd.className = "score-loop score-loop-end";
    this.loopEnd.dataset.loopEnd = "";
    this.body.append(
      this.selectionOverlay,
      this.playhead,
      this.loopStart,
      this.loopEnd,
    );
    this.shadow.append(style, this.body);
    this.body.addEventListener("click", this.click);
    this.body.addEventListener("pointerdown", this.pointerDown);
    this.body.addEventListener("pointermove", this.pointerMove);
    this.body.addEventListener("pointerup", this.pointerUp);
    this.body.addEventListener("pointercancel", this.pointerCancel);
    this.body.addEventListener("lostpointercapture", this.pointerCancel);
    this.body.addEventListener("keydown", this.keyDown);
    if (typeof IntersectionObserver !== "undefined")
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const slot = this.slots.get(
              (entry.target as HTMLElement).dataset.fragment!,
            );
            if (!slot || slot.element !== entry.target) continue;
            slot.visible = entry.isIntersecting;
            this.syncMount(slot);
          }
        },
        { root: this.viewport, rootMargin: "500px 0px" },
      );
    this.setTheme(config.theme ?? "light");
  }
  private async request(
    message:
      | { type: "layout"; input: NotationRenderRequest }
      | { type: "fragment"; fragment: string; revision: number },
  ): Promise<unknown> {
    if (this.disposed) throw new Error("谱面已销毁");
    if (!this.worker && !this.direct) {
      if (this.config.createWorker || typeof Worker !== "undefined") {
        const worker =
          this.config.createWorker?.() ??
          new Worker(new URL("./notation-worker.ts", import.meta.url), {
            type: "module",
          });
        this.worker = worker;
        this.workerListeners = new AbortController();
        const { signal } = this.workerListeners;
        worker.addEventListener(
          "message",
          (
            event: MessageEvent<{
              id: number;
              result?: unknown;
              error?: string;
            }>,
          ) => {
            if (this.worker !== worker) return;
            const item = this.pending.get(event.data.id);
            if (!item) return;
            clearTimeout(item.timer);
            this.pending.delete(event.data.id);
            if (event.data.error) item.reject(new Error(event.data.error));
            else item.resolve(event.data.result);
          },
          { signal },
        );
        worker.addEventListener("error", () => {
          if (this.worker === worker) this.failWorker(new Error("排版 Worker 失败"));
        }, { signal });
      } else {
        const { IndependentNotationRenderer } =
          await import("./notation-renderer.ts");
        if (this.disposed) throw new Error("谱面已销毁");
        this.direct = new IndependentNotationRenderer();
      }
    }
    if (this.direct)
      return message.type === "layout"
        ? this.direct.render(message.input)
        : this.direct.fragment(message.fragment, message.revision);
    return new Promise((resolve, reject) => {
      const id = ++this.rpcId;
      const timer = setTimeout(
        () => this.failWorker(new Error("排版超时")),
        45_000,
      );
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker!.postMessage({ id, ...message });
      } catch (error) {
        this.failWorker(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    });
  }
  private failWorker(error: Error) {
    this.workerListeners?.abort();
    this.workerListeners = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    this.sentSong = undefined;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }
  render(
    song: SongDocument,
    partId: number,
    options: IndependentRenderOptions,
  ): Promise<{
    lineCount: number;
    diagnostics: NotationLayout["diagnostics"];
  }> {
    if (this.disposed) return Promise.reject(new Error("谱面已销毁"));
    if (options.signal?.aborted) return Promise.reject(aborted());
    const session = options.session ?? 0;
    if (session !== this.patchSession) {
      this.patches.clear();
      this.patchSession = session;
    }
    if (options.changes)
      this.patches.set(options.changes.revision, options.changes);
    this.queued?.reject(aborted());
    return new Promise((resolve, reject) => {
      this.queued = {
        song,
        partId,
        options: { ...options, visibleTrackIds: options.visibleTrackIds?.slice() },
        sequence: ++this.sequence,
        resolve,
        reject,
      };
      void this.drain();
    });
  }
  private async drain() {
    if (this.running || !this.queued) return;
    this.running = true;
    while (this.queued && !this.disposed) {
      const job = this.queued;
      this.queued = undefined;
      try {
        job.options.signal?.throwIfAborted();
        await ensureFont(
          this.config.container.ownerDocument,
          this.config.fontUrl ?? "/assets/Bravura.woff2",
        );
        job.options.signal?.throwIfAborted();
        const session = job.options.session ?? 0;
        const accumulated: ChangeSet[] = [];
        let version = this.sentRevision;
        if (this.sentSession === session)
          while (version < job.options.revision) {
            const change = this.patches.get(version + 1);
            if (!change || change.baseRevision !== version) break;
            accumulated.push(change);
            version = change.revision;
          }
        const delta =
          this.sentSession === session &&
          version === job.options.revision &&
          accumulated.length > 0;
        const input: NotationRenderRequest = {
          ...(delta
            ? {
                baseRevision: this.sentRevision,
                patches: accumulated.flatMap((change) => [
                  ...change.documentPatches,
                ]),
              }
            : job.song !== this.sentSong || this.sentSession !== session
              ? { song: job.song }
              : {}),
          session,
          partId: job.partId,
          width: Math.max(280, this.config.container.clientWidth),
          scale: job.options.scale,
          notation: job.options.notation,
          scoreView: job.options.scoreView,
          visibleTrackIds: job.options.visibleTrackIds,
          revision: job.options.revision,
          firstChangedMeasure: accumulated.length
            ? Math.min(...accumulated.map((change) => change.fromMeasure))
            : (job.options.firstChangedMeasure ??
              job.options.changes?.fromMeasure),
        };
        let layout: NotationLayout;
        try {
          layout = (await this.request({
            type: "layout",
            input,
          })) as NotationLayout;
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== "NOTATION_SNAPSHOT_REQUIRED"
          )
            throw error;
          layout = (await this.request({
            type: "layout",
            input: {
              ...input,
              song: job.song,
              patches: undefined,
              baseRevision: undefined,
              firstChangedMeasure: undefined,
            },
          })) as NotationLayout;
        }
        this.sentSong = job.song;
        this.sentSession = session;
        this.sentRevision = job.options.revision;
        if (this.patchSession === session)
          for (const revision of this.patches.keys())
            if (revision <= job.options.revision) this.patches.delete(revision);
        if (
          this.disposed ||
          job.sequence !== this.sequence ||
          job.options.signal?.aborted
        )
          throw aborted();
        if (this.song !== job.song) this.endDrag();
        this.song = job.song;
        this.show(layout);
        job.resolve({
          lineCount: layout.lineCount,
          diagnostics: layout.diagnostics,
        });
      } catch (error) {
        job.reject(error);
      }
    }
    this.running = false;
  }
  private show(layout: NotationLayout) {
    const top =
      this.viewport.getBoundingClientRect().top -
      this.body.getBoundingClientRect().top;
    const anchor = this.layout?.beats.find((beat) => beat.staff.y >= top);
    const offset = anchor ? anchor.staff.y - top : 0;
    this.layout = layout;
    this.geometry = new Map(
      layout.beats.map((beat) => [key(beat.selection), beat]),
    );
    this.body.style.setProperty("--music-font-size", `${layout.musicFontSize}px`);
    this.body.style.height = `${layout.height}px`;
    const contentWidth = layout.fragments.reduce((width, fragment) => Math.max(width, fragment.x + fragment.width), layout.width);
    this.body.style.width = `${contentWidth}px`;
    // A system containing an unbreakable measure can exceed the requested width.
    // Host styling may extend its paper without resizing the measured score node.
    this.viewport.style.setProperty("--score-right-overflow", `${contentWidth - layout.width}px`);
    const ids = new Set(layout.fragments.map((fragment) => fragment.id));
    for (const [id, slot] of this.slots)
      if (!ids.has(id)) {
        this.observer?.unobserve(slot.element);
        slot.element.remove();
        this.slots.delete(id);
      }
    this.rows = layout.fragments.map((fragment, index) => {
      let slot = this.slots.get(fragment.id);
      if (!slot) {
        const element = document.createElement("div");
        element.className = "score-fragment";
        element.dataset.fragment = fragment.id;
        slot = {
          id: fragment.id,
          element,
          mounted: false,
          requested: false,
          visible: !this.observer && index < 4,
        };
        this.slots.set(fragment.id, slot);
        this.body.insertBefore(element, this.selectionOverlay);
        this.observer?.observe(element);
      }
      slot.element.dataset.line = String(index);
      if (!this.observer) slot.visible = index < 4;
      slot.element.style.cssText = `position:absolute;left:${fragment.x}px;top:${fragment.y}px;width:${fragment.width}px;height:${fragment.height}px`;
      return { slot, top: fragment.y, bottom: fragment.y + fragment.height, maxBottom: 0 };
    }).sort((a, b) => a.top - b.top);
    // Rows can overlap in multi-staff layouts. Prefix maxima let us skip
    // every row wholly above a beat without assuming equal row heights.
    let bottom = -Infinity;
    for (const row of this.rows) {
      bottom = Math.max(bottom, row.bottom);
      row.maxBottom = bottom;
    }
    if (anchor) {
      const next = this.geometry.get(key(anchor.selection));
      if (next)
        this.playbackScroll.scrollTo(
          this.viewport.scrollTop + next.staff.y - offset - top,
        );
    }
    this.playbackScroll.resetTarget();
    this.paint(true);
  }
  private retainBeat(slots: Set<Slot>, beat?: NotationBeatGeometry) {
    if (!beat) return;
    const { y, height } = beat.bounds;
    let low = 0, high = this.rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.rows[mid].maxBottom <= y) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < this.rows.length && this.rows[i].top < y + height; i++)
      if (this.rows[i].bottom > y) slots.add(this.rows[i].slot);
  }
  private updateRetained(reflow: boolean) {
    const previous = this.retained;
    this.retained = new Set();
    this.retainBeat(this.retained, this.markers.get(this.playhead));
    if (this.selection && this.layout) {
      const { partId, startMeasure, endMeasure } = this.selection;
      const measures = measureStaves(this.layout, partId);
      for (const measure of [startMeasure, endMeasure])
        for (const beat of measures[measure] ?? []) this.retainBeat(this.retained, beat);
    }
    if (reflow) {
      for (const slot of this.slots.values()) this.syncMount(slot);
    } else {
      for (const slot of previous) if (!this.retained.has(slot)) this.syncMount(slot);
      for (const slot of this.retained) if (!previous.has(slot)) this.syncMount(slot);
    }
  }
  private syncMount(slot: Slot) {
    if (!this.layout || this.disposed) return;
    if (!slot.visible && !this.retained.has(slot)) {
      if (slot.mounted) slot.element.replaceChildren();
      slot.mounted = false;
      return;
    }
    if (slot.mounted || slot.requested) return;
    slot.requested = true;
    void this.loadFragment(slot, this.layout.revision);
  }
  private async loadFragment(slot: Slot, revision: number) {
    const id = slot.id;
    try {
      const svg = await this.request({ type: "fragment", fragment: id, revision });
      if (
        this.disposed || this.layout?.revision !== revision ||
        this.slots.get(id) !== slot || (!slot.visible && !this.retained.has(slot)) ||
        typeof svg !== "string"
      ) return;
      // Trusted output of the pinned alphaTab renderer; user labels are escaped by its SVG backend.
      slot.element.innerHTML = svg;
      slot.mounted = true;
    } catch (error) {
      if (!this.disposed && this.layout?.revision === revision && this.slots.get(id) === slot)
        this.config.onError?.(error instanceof Error ? error : new Error(String(error)));
    } finally {
      slot.requested = false;
      if (!this.disposed && this.layout?.revision !== revision && this.slots.get(id) === slot) {
        // An unchanged prefix can keep its ID across revisions. Retry only
        // this pending row, and only if the new layout still needs it.
        this.syncMount(slot);
      }
    }
  }
  setContextSelection(selection?: ScoreContextSelection, reveal: boolean | SelectionFocus = false) {
    const changed = this.selection?.partId !== selection?.partId || this.selection?.startMeasure !== selection?.startMeasure || this.selection?.endMeasure !== selection?.endMeasure;
    this.selection = selection && { ...selection };
    if (!this.drag && changed) {
      this.selectionAnchor = selection?.startMeasure;
      this.selectionFocus = selection?.endMeasure;
    }
    this.paint();
    if (!selection || !reveal || this.drag?.active) return;
    const measure = reveal === true ? selection.startMeasure : reveal.measure;
    const beat = this.layout && measureStaves(this.layout, selection.partId)[measure]?.[0];
    if (beat) this.reveal(beat);
  }
  private reveal(geometry: NotationBeatGeometry) {
    const top = this.body.getBoundingClientRect().top + geometry.staff.y;
    const bounds = this.viewport.getBoundingClientRect();
    if (
      top < bounds.top + 24 ||
      top + geometry.staff.height > bounds.bottom - 24
    )
      this.playbackScroll.scrollTo(
        this.viewport.scrollTop + top - bounds.top - 48,
      );
  }
  moveCursor(
    selection?: ScoreSelection,
    follow = false,
    loop?: IndependentNotationLoop,
  ) {
    this.cursor = selection;
    this.loop = loop;
    this.paint();
    const geometry = this.markers.get(this.playhead);
    const reveal = this.playbackScroll.shouldFollow(
      follow && !this.drag?.active,
      geometry?.staff.y,
      () => {
        if (!geometry) return false;
        const top = this.body.getBoundingClientRect().top + geometry.staff.y;
        const bounds = this.viewport.getBoundingClientRect();
        return (
          top >= bounds.top + 24 &&
          top + geometry.staff.height <= bounds.bottom - 24
        );
      },
    );
    if (reveal && geometry) this.reveal(geometry);
  }
  private paint(reflow = false) {
    let updateRows = reflow;
    const selectionKey = this.selection ? `${this.selection.partId}/${this.selection.startMeasure}/${this.selection.endMeasure}` : "";
    if (this.paintedContext?.layout !== this.layout || this.paintedContext?.key !== selectionKey) {
      updateRows = true;
      this.paintedContext = { layout: this.layout, key: selectionKey };
      this.selectionOverlay.replaceChildren();
      this.selectionOverlay.style.display = this.selection ? "block" : "none";
      if (this.layout && this.selection) for (const rect of contextSelectionRects(this.layout, this.selection)) {
        const region = document.createElement("div");
        region.className = "score-context-range";
        region.style.cssText = `left:${rect.x}px;top:${rect.y - 4}px;width:${rect.width}px;height:${rect.height + 8}px`;
        this.selectionOverlay.append(region);
      }
    }
    for (const [selection, element] of [
      [this.cursor, this.playhead],
      [this.loop?.start, this.loopStart],
      [this.loop?.end, this.loopEnd],
    ] as const) {
      const geometry = selection && this.geometry.get(key(selection));
      if (this.markers.get(element) === geometry) continue;
      if (element === this.playhead) updateRows = true;
      if (!geometry) {
        this.markers.delete(element);
        element.style.display = "none";
        continue;
      }
      this.markers.set(element, geometry);
      const staff = geometry.system ?? geometry.staff;
      element.style.cssText = `display:block;left:${geometry.x}px;top:${staff.y - 5}px;width:2px;height:${staff.height + 10}px`;
    }
    if (updateRows) this.updateRetained(reflow);
  }
  private localPoint(clientX: number, clientY: number) {
    const bounds = this.body.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }
  private click = (event: MouseEvent) => {
    if (this.suppressClick) { this.suppressClick = false; event.preventDefault(); return; }
    if (!this.layout || !this.song) return;
    const { x, y } = this.localPoint(event.clientX, event.clientY);
    const candidate = hitTestNotation(this.layout, x, y);
    if (candidate) this.config.onSeek(candidate.selection);
  };
  private pointerDown = (event: PointerEvent) => {
    if (this.config.contextSelection === false || event.button !== 0 || this.drag || !this.layout || !this.song) return;
    const { x, y } = this.localPoint(event.clientX, event.clientY);
    const candidate = hitTestNotation(this.layout, x, y);
    if (!candidate || !this.song.parts.find(part => part.partId === candidate.selection.partId)?.measures[candidate.selection.measure]) return;
    this.suppressClick = false;
    this.suppressClick = false;
    this.drag = {
      pointerId: event.pointerId, x, y, clientX: event.clientX, clientY: event.clientY,
      anchor: candidate.selection, active: false,
      previous: this.selection, previousAnchor: this.selectionAnchor, previousFocus: this.selectionFocus,
    };
    this.body.focus({ preventScroll: true });
    this.body.setPointerCapture?.(event.pointerId);
  };
  private updateDrag() {
    const drag = this.drag;
    if (!drag || !this.layout || !this.song) return;
    const { x, y } = this.localPoint(drag.clientX, drag.clientY);
    const part = this.song.parts.find(part => part.partId === drag.anchor.partId)!;
    const focus = nearestMeasure(this.layout, part.partId, part.measures.length, x, y);
    if (focus === undefined) return;
    const anchor = drag.anchor.measure;
    this.selectionAnchor = anchor;
    this.selectionFocus = focus;
    const selection = { partId: part.partId, startMeasure: Math.min(anchor, focus), endMeasure: Math.max(anchor, focus) };
    if (this.selection?.partId === selection.partId &&
        this.selection.startMeasure === selection.startMeasure && this.selection.endMeasure === selection.endMeasure)
      return;
    this.setContextSelection(selection);
    this.config.onContextSelection?.(selection);
  }
  private pointerMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.clientX = event.clientX; drag.clientY = event.clientY;
    if (!drag.active) {
      const point = this.localPoint(event.clientX, event.clientY);
      if (Math.hypot(point.x - drag.x, point.y - drag.y) < 5) return;
      drag.active = true;
      this.body.dataset.selecting = "true";
    }
    event.preventDefault();
    this.updateDrag();
    this.startAutoScroll();
  };
  private startAutoScroll() {
    if (this.scrollFrame !== undefined) return;
    const window = this.body.ownerDocument.defaultView;
    if (!window?.requestAnimationFrame) return;
    const step = () => {
      this.scrollFrame = undefined;
      if (!this.drag?.active || this.disposed) return;
      const bounds = this.viewport.getBoundingClientRect();
      if (bounds.height <= 0) return;
      const edge = 48, y = this.drag.clientY;
      const delta = y < bounds.top + edge ? -Math.min(18, (bounds.top + edge - y) / 3) : y > bounds.bottom - edge ? Math.min(18, (y - bounds.bottom + edge) / 3) : 0;
      const max = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
      const next = Math.max(0, Math.min(max, this.viewport.scrollTop + delta));
      if (!delta || next === this.viewport.scrollTop) return;
      this.viewport.scrollTop = next;
      this.updateDrag();
      this.scrollFrame = window.requestAnimationFrame(step);
    };
    this.scrollFrame = window.requestAnimationFrame(step);
  }
  private endDrag(cancelled = false) {
    const drag = this.drag;
    if (!drag) return;
    this.suppressClick = drag.active && !cancelled;
    this.drag = undefined;
    delete this.body.dataset.selecting;
    const window = this.body.ownerDocument.defaultView;
    if (this.scrollFrame !== undefined) window?.cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = undefined;
    if (this.body.hasPointerCapture?.(drag.pointerId)) this.body.releasePointerCapture(drag.pointerId);
    if (cancelled && drag.active) {
      this.setContextSelection(drag.previous);
      this.selectionAnchor = drag.previousAnchor;
      this.selectionFocus = drag.previousFocus;
      this.config.onContextSelection?.(drag.previous);
    }
  }
  private pointerUp = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active && (event.clientX !== drag.clientX || event.clientY !== drag.clientY)) {
      drag.clientX = event.clientX;
      drag.clientY = event.clientY;
      this.updateDrag();
    }
    this.endDrag();
  };
  private pointerCancel = (event: PointerEvent) => {
    if (this.drag?.pointerId === event.pointerId) this.endDrag(true);
  };
  private keyDown = (event: KeyboardEvent) => {
    if (this.config.contextSelection === false || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
      this.endDrag(); this.setContextSelection(undefined); this.config.onContextSelection?.(undefined); event.preventDefault(); return;
    }
    if (this.drag || !event.shiftKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const partId = this.selection?.partId ?? this.cursor?.partId ?? this.layout?.beats[0]?.selection.partId;
    const part = this.song?.parts.find(part => part.partId === partId);
    if (!part?.measures.length) return;
    const anchor = Math.min(part.measures.length - 1, this.selectionAnchor ?? this.cursor?.measure ?? 0);
    const focus = Math.max(0, Math.min(part.measures.length - 1, (this.selectionFocus ?? anchor) + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1)));
    const selection = { partId: part.partId, startMeasure: Math.min(anchor, focus), endMeasure: Math.max(anchor, focus) };
    // Keep the moving end visible even when the normalized range starts at the anchor.
    const target = { measure: focus };
    this.setContextSelection(selection, target);
    this.selectionAnchor = anchor; this.selectionFocus = focus;
    this.config.onContextSelection?.(selection, target);
    event.preventDefault(); event.stopPropagation();
  };
  setTheme(theme: ScoreTheme) {
    this.body.dataset.theme = theme;
    this.config.container.setAttribute("color-scheme", theme);
  }
  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.sequence++;
    this.queued?.reject(new Error("谱面已销毁"));
    this.queued = undefined;
    this.failWorker(new Error("谱面已销毁"));
    this.direct?.destroy();
    this.observer?.disconnect();
    this.playbackScroll.destroy();
    this.viewport.style.removeProperty("--score-right-overflow");
    this.endDrag();
    this.body.removeEventListener("click", this.click);
    this.body.removeEventListener("pointerdown", this.pointerDown);
    this.body.removeEventListener("pointermove", this.pointerMove);
    this.body.removeEventListener("pointerup", this.pointerUp);
    this.body.removeEventListener("pointercancel", this.pointerCancel);
    this.body.removeEventListener("lostpointercapture", this.pointerCancel);
    this.body.removeEventListener("keydown", this.keyDown);
    this.slots.clear();
    this.retained.clear();
    this.markers.clear();
    this.rows = [];
    this.geometry.clear();
    this.shadow.replaceChildren();
  }
}

export function hitTestNotation(
  layout: NotationLayout,
  x: number,
  y: number,
  selection?: ScoreSelection,
) {
  const onNote = (note: NotationBeatGeometry["notes"][number]) =>
    x >= note.bounds.x - 5 && x <= note.bounds.x + note.bounds.width + 5 &&
    y >= note.bounds.y - 4 && y <= note.bounds.y + note.bounds.height + 4;
  // Ledger-line noteheads can fall well outside the staff. Include those
  // hits without making the empty space between staves selectable.
  const candidates = layout.beats.filter(
    (beat) =>
      (y >= beat.staff.y - 16 && y <= beat.staff.y + beat.staff.height + 16) ||
      beat.notes.some(onNote),
  );
  if (!candidates.length) return undefined;
  candidates.sort(
    (a, b) =>
      Math.abs(a.x - x) - Math.abs(b.x - x) ||
      (a.selection.voice === selection?.voice
        ? -1
        : b.selection.voice === selection?.voice
          ? 1
          : a.selection.voice - b.selection.voice),
  );
  // Exact note hits may belong to a different voice than the keyboard cursor.
  // Preserve the current voice only when clicking an empty beat/string area.
  const hits = candidates.flatMap((geometry) =>
    geometry.notes
      .filter(onNote)
      .map((note) => ({ geometry, note })),
  );
  hits.sort(
    (a, b) =>
      Math.hypot(
        a.note.bounds.x + a.note.bounds.width / 2 - x,
        a.note.bounds.y + a.note.bounds.height / 2 - y,
      ) -
      Math.hypot(
        b.note.bounds.x + b.note.bounds.width / 2 - x,
        b.note.bounds.y + b.note.bounds.height / 2 - y,
      ),
  );
  const geometry = hits[0]?.geometry ?? candidates[0];
  const note = hits[0]?.note;
  return {
    geometry,
    note,
    selection: {
      ...(note?.selection ?? geometry.selection),
      string: note?.selection.string ?? selection?.string ?? 0,
    },
  };
}
