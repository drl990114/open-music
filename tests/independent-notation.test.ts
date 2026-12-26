import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { IndependentNotationRenderer } from "../packages/engine/src/independent/notation-renderer.ts";
import {
  contextSelectionRects,
  hitTestNotation,
  IndependentNotationView,
} from "../packages/engine/src/independent/notation.ts";
import type { ChangeSet } from "../packages/engine/src/document.ts";
import type { NotationRenderRequest } from "../packages/engine/src/independent/notation-renderer.ts";
import type { SongDocument } from "../packages/engine/src/model/score.ts";

function fixture(bars = 16): SongDocument {
  return {
    title: "Notation exercise",
    artist: "",
    songId: 1,
    revisionId: 1,
    defaultTrack: 7,
    source: "file",
    parts: [
      {
        partId: 7,
        name: "Guitar",
        instrumentId: 25,
        strings: 6,
        tuning: [64, 59, 55, 50, 45, 40],
        measures: Array.from({ length: bars }, () => ({
          signature: [4, 4],
          voices: [
            {
              beats: Array.from({ length: 4 }, (_, fret) => ({
                type: 4,
                duration: [1, 4],
                notes: [{ fret, string: fret }],
              })),
            },
          ],
        })),
      },
    ],
  };
}
afterEach(() => vi.unstubAllGlobals());
describe("independent notation adapter", () => {
  it("uses the engraving font size independently of the UI and leaves zoom to the SVG", async () => {
    const dom = new JSDOM('<div style="font-size:13px"></div>');
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("Worker", undefined);
    const add = vi.fn();
    Object.defineProperty(document, "fonts", { value: { add } });
    vi.stubGlobal("FontFace", class {
      constructor(readonly family: string, readonly source: string, readonly descriptors?: FontFaceDescriptors) {}
      async load() { return this; }
    });
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 900 });
    const view = new IndependentNotationView({ container, onContextSelection: vi.fn(), onSeek: vi.fn() });
    const song = fixture(2);
    for (const scale of [1, 1.5]) {
      await view.render(song, 7, { scale, notation: "std", revision: 0 });
      const score = view.shadow.querySelector<HTMLElement>(".independent-score")!;
      expect(score.style.getPropertyValue("--music-font-size")).toBe("36px");
    }
    expect(add).toHaveBeenCalledTimes(2);
    const [base, dynamics] = add.mock.calls.map(([face]) => face);
    expect(dynamics.source).toBe(base.source);
    expect(dynamics.descriptors).toMatchObject({ unicodeRange: "U+E520-E53F", sizeAdjust: "72%" });
    view.destroy();
    dom.window.close();
  });

  it("keeps selection independent of playback and retains the host accent as a fallback", () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("Worker", undefined);
    const container = document.querySelector("div")!;
    const view = new IndependentNotationView({ container, onContextSelection: vi.fn(), onSeek: vi.fn() });
    const styles = view.shadow.querySelector("style")!.textContent.replace(/\s+/g, "");
    expect(styles).toMatch(/\.score-context-range\{[^}]*var\(--score-accent,var\(--color-accent,/);
    for (const selector of [".score-loop", ".score-playhead"]) {
      const rule = styles.split(selector + "{")[1]?.split("}")[0];
      expect(rule).toContain("var(--score-playback-accent,var(--color-accent,");
    }
    view.destroy();
    dom.window.close();
  });

  it("renders visible subsets in score order and invalidates layout caches at the same document revision", () => {
    const song = fixture(8), renderer = new IndependentNotationRenderer();
    for (const [partId, name] of [[12, "Piano"], [18, "Bass"]] as const)
      song.parts.push({ ...structuredClone(song.parts[0]), partId, name });
    const before = structuredClone(song);
    const input = { song, partId: 7, width: 500, scale: 1, notation: "tab" as const, revision: 0, session: "filtered", scoreView: "full" as const };
    const full = renderer.render(input);
    const subset = renderer.render({ ...input, song: undefined, visibleTrackIds: [18, 12], firstChangedMeasure: 4 });
    expect([...new Set(subset.beats.map((beat) => beat.selection.partId))]).toEqual([12, 18]);
    const piano = subset.beats.find((beat) => beat.selection.partId === 12)!;
    const bass = subset.beats.find((beat) => beat.selection.partId === 18)!;
    expect(piano.staff.y).toBeLessThan(bass.staff.y);
    expect(piano.system).toEqual(bass.system);
    const svg = subset.fragments.map((fragment) => renderer.fragment(fragment.id, 0)).join("");
    expect(svg).toContain("Piano"); expect(svg).toContain("Bass"); expect(svg).not.toContain("Guitar");
    const fresh = new IndependentNotationRenderer();
    const freshSubset = fresh.render({ ...input, visibleTrackIds: [12, 18] });
    expect(subset.beats).toEqual(freshSubset.beats);
    expect(subset.fragments.map(({ firstMeasure, lastMeasure }) => [firstMeasure, lastMeasure]))
      .toEqual(freshSubset.fragments.map(({ firstMeasure, lastMeasure }) => [firstMeasure, lastMeasure]));
    const single = renderer.render({ ...input, song: undefined, visibleTrackIds: [18] });
    expect(new Set(single.beats.map((beat) => beat.selection.partId))).toEqual(new Set([18]));
    expect(single.beats.every((beat) => beat.system)).toBe(true);
    const singleSvg = single.fragments.map((fragment) => renderer.fragment(fragment.id, 0)).join("");
    expect(singleSvg.match(/>Bass</g)?.length).toBe(single.lineCount);
    const expanded = renderer.render({ ...input, song: undefined });
    expect(expanded.beats).toEqual(full.beats);
    expect(song).toEqual(before);
    renderer.destroy(); fresh.destroy();
  });

  it("rejects invalid selections without corrupting the loaded notation snapshot", () => {
    const song = fixture(2), renderer = new IndependentNotationRenderer();
    const input = { song, partId: 7, width: 900, scale: 1, notation: "tab" as const, revision: 0, scoreView: "full" as const };
    const before = renderer.render(input);
    for (const ids of [[], [12], [7, 7], Array<number>(1)])
      expect(() => renderer.render({ ...input, song: fixture(3), revision: 1, visibleTrackIds: ids })).toThrow("可见音轨");
    expect(renderer.render({ ...input, song: undefined }).beats).toEqual(before.beats);
    renderer.destroy();
  });

  it("passes visibility through the view and provides playhead geometry for a shorter visible track's empty ending", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document); vi.stubGlobal("window", dom.window); vi.stubGlobal("Worker", undefined);
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 900 });
    const song = fixture(3), renderer = new IndependentNotationRenderer();
    song.parts.push({ ...structuredClone(song.parts[0]), partId: 12, name: "Short part", measures: structuredClone(song.parts[0].measures.slice(0, 1)) });
    const before = structuredClone(song);
    const options = { scale: 1, notation: "tab" as const, revision: 0, scoreView: "full" as const, visibleTrackIds: [12] };
    const layout = renderer.render({ song, partId: 7, width: 900, ...options });
    expect(new Set(layout.beats.map((beat) => beat.selection.partId))).toEqual(new Set([12]));
    const ending = layout.beats.find((beat) => beat.selection.measure === 2)!;
    expect(ending).toBeDefined();
    const view = new IndependentNotationView({ container, onContextSelection: vi.fn(), onSeek: vi.fn() });
    const rendering = view.render(song, 7, options);
    options.visibleTrackIds.push(7);
    await rendering;
    view.moveCursor(ending.selection);
    const line = view.shadow.querySelector<HTMLElement>(".score-playhead")!;
    expect(line.style.display).not.toBe("none");
    expect(parseFloat(line.style.top)).toBe(ending.system!.y - 5);
    expect(parseFloat(line.style.height)).toBe(ending.system!.height + 10);
    expect(song).toEqual(before);
    view.destroy(); renderer.destroy(); dom.window.close();
  });

  it("retains short-track empty-bar geometry across incremental suffix updates", () => {
    const song = fixture(24), renderer = new IndependentNotationRenderer();
    song.parts.push({ ...structuredClone(song.parts[0]), partId: 12, measures: structuredClone(song.parts[0].measures.slice(0, 1)) });
    const input = { song, partId: 7, width: 500, scale: 1, notation: "tab" as const, revision: 0, scoreView: "full" as const, visibleTrackIds: [12, 7] };
    const initial = renderer.render(input);
    const suffix = structuredClone(song);
    suffix.parts[0].measures[20].voices[0].beats[0].notes[0].fret = 9;
    const updated = renderer.render({
      ...input, song: undefined, revision: 1, baseRevision: 0, firstChangedMeasure: 20,
      patches: [{ op: "replace", path: ["parts", 0, "measures", 20, "voices", 0, "beats", 0, "notes", 0, "fret"], value: 9 }],
    });
    const prefix = (layout: typeof initial) => layout.beats.filter((beat) => beat.selection.partId === 12 && beat.selection.measure < 5);
    expect(prefix(updated)).toEqual(prefix(initial));
    const fresh = new IndependentNotationRenderer();
    expect(updated.beats).toEqual(fresh.render({ ...input, song: suffix, revision: 1 }).beats);
    renderer.destroy(); fresh.destroy();
  });

  it("renders every instrument in full-score systems and restores isolated track geometry", () => {
    const song = fixture(2), renderer = new IndependentNotationRenderer();
    const second = structuredClone(song.parts[0]);
    second.partId = 12; second.name = "Second instrument";
    song.parts.push(second);
    const before = structuredClone(song);
    const input = { song, partId: 7, width: 900, scale: 1, notation: "tab" as const, revision: 0, session: "ensemble" };
    const full = renderer.render({ ...input, scoreView: "full" });
    expect(new Set(full.beats.map((beat) => beat.selection.partId))).toEqual(new Set([7, 12]));
    const first = full.beats.find((beat) => beat.selection.partId === 7)!;
    const other = full.beats.find((beat) => beat.selection.partId === 12)!;
    expect(other.staff.y).toBeGreaterThan(first.staff.y);
    expect(first.system).toEqual(other.system);
    expect(first.system!.height).toBeGreaterThan(first.staff.height);
    const svg = full.fragments.map((fragment) => renderer.fragment(fragment.id, 0)).join("");
    expect(svg).toContain("Guitar"); expect(svg).toContain("Second instrumen");
    const track = renderer.render({ ...input, song: undefined, scoreView: "track" });
    expect(new Set(track.beats.map((beat) => beat.selection.partId))).toEqual(new Set([7]));
    expect(track.beats[0].system).toBeUndefined();
    const again = renderer.render({ ...input, song: undefined, scoreView: "full" });
    expect(again.beats).toEqual(full.beats);
    expect(song).toEqual(before);
    second.measures[1].voices = [19, 17, 17, 19].map((fret) => ({
      beats: [{ type: 1, duration: [1, 1], notes: [{ fret, string: 1 }] }],
    }));
    const polyphonic = renderer.render({ ...input, song, revision: 1, scoreView: "full" });
    expect(new Set(polyphonic.beats.map((beat) => beat.selection.partId))).toEqual(new Set([7, 12]));
    expect(polyphonic.diagnostics.some((item) => item.code === "separate-voice-staves")).toBe(true);
    const staffRects = contextSelectionRects(polyphonic, { partId: 12, startMeasure: 1, endMeasure: 1 });
    const staves = polyphonic.beats.filter(beat => beat.selection.partId === 12 && beat.selection.measure === 1);
    expect(staffRects.length).toBeGreaterThan(1);
    expect(staves.every(beat => staffRects.some(rect =>
      rect.y === beat.staff.y && rect.x <= beat.staff.x && rect.x + rect.width >= beat.staff.x + beat.staff.width,
    ))).toBe(true);
    renderer.destroy();
  });

  it("uses compact horizontal instrument labels on every full-score system without renaming the source", () => {
    const song = fixture(8), renderer = new IndependentNotationRenderer();
    song.parts[0].name = "主旋律 · Clean electric guitar";
    const other = structuredClone(song.parts[0]);
    other.partId = 12; other.name = "电钢琴 · Electric piano"; song.parts.push(other);
    const before = structuredClone(song);
    const layout = renderer.render({ song, partId: 7, width: 500, scale: 1, notation: "tab", revision: 0, scoreView: "full" });
    expect(layout.lineCount).toBeGreaterThan(1);
    const fragments = layout.fragments.map((fragment) => renderer.fragment(fragment.id, 0) ?? "");
    const svg = fragments.join("");
    expect(svg).toContain("主旋律"); expect(svg).toContain("电钢琴");
    expect(svg).not.toContain("Clean electric guitar"); expect(svg).not.toContain("Electric piano");
    const dom = new JSDOM(`<main>${svg}</main>`);
    const labels = [...dom.window.document.querySelectorAll("text")].filter((element) => element.textContent === "主旋律" || element.textContent === "电钢琴");
    expect(labels.length).toBeGreaterThanOrEqual(layout.lineCount * 2);
    expect(labels.every((element) => !element.closest('[transform*="rotate"]'))).toBe(true);
    expect(song).toEqual(before);
    dom.window.close(); renderer.destroy();
  });
  it("draws a full-score playback line across all staves without selecting a particular instrument", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("Worker", undefined);
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 900 });
    const song = fixture(1), renderer = new IndependentNotationRenderer();
    const other = structuredClone(song.parts[0]); other.partId = 12; song.parts.push(other);
    const layout = renderer.render({ song, partId: 7, width: 900, scale: 1, notation: "tab", revision: 0, scoreView: "full" });
    const view = new IndependentNotationView({ container, onContextSelection: vi.fn(), onSeek: vi.fn() });
    await view.render(song, 7, { scale: 1, notation: "tab", revision: 0, scoreView: "full" });
    view.moveCursor(layout.beats[0].selection);
    const line = view.shadow.querySelector<HTMLElement>(".score-playhead")!;
    const lowerStaff = layout.beats.find((beat) => beat.selection.partId === 12)!.staff;
    expect(parseFloat(line.style.top)).toBeLessThanOrEqual(layout.beats[0].staff.y);
    expect(parseFloat(line.style.top) + parseFloat(line.style.height)).toBeGreaterThanOrEqual(lowerStaff.y + lowerStaff.height);
    expect(view.shadow.querySelector<HTMLElement>(".score-selection")!.style.display).toBe("none");
    view.destroy(); renderer.destroy(); dom.window.close();
  });
  it("hits high ledger lines without extending the empty click area beyond the staff", () => {
    const song = fixture(1);
    const renderer = new IndependentNotationRenderer();
    song.parts[0].measures[0].voices[0].beats[0].notes[0] = { string: 0, fret: 21 };
    const layout = renderer.render({ song, partId: 7, width: 900, scale: 1, notation: "std", revision: 0 });
    const beat = layout.beats[0], note = beat.notes[0];
    const y = note.bounds.y + note.bounds.height / 2;
    expect(y).toBeLessThan(beat.staff.y - 16);
    expect(hitTestNotation(layout, note.bounds.x + 1, y)?.selection).toEqual(note.selection);
    expect(hitTestNotation(layout, 1, y)).toBeUndefined();
    renderer.destroy();
  });
  it("selects the clicked note's voice even while another voice owns the keyboard cursor", () => {
    const song = fixture(1),
      renderer = new IndependentNotationRenderer();
    song.parts[0].measures[0].voices = [0, 5].map((string) => ({
      beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 0, string }] }],
    }));
    const layout = renderer.render({
      song,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab",
      revision: 0,
    });
    const secondVoice = layout.beats.find(
      (beat) => beat.selection.voice === 1,
    )!;
    const note = secondVoice.notes[0];
    expect(
      hitTestNotation(
        layout,
        note.bounds.x + note.bounds.width / 2,
        note.bounds.y + note.bounds.height / 2,
        { ...secondVoice.selection, voice: 0 },
      )?.selection,
    ).toEqual(note.selection);
    renderer.destroy();
  });
  it("uses separate display staves for alphaTab's overlapping four-voice notehead failure", () => {
    const song = fixture(2);
    song.parts[0].measures[1].voices = [19, 17, 17, 19].map((fret) => ({
      beats: [{ type: 1, duration: [1, 1], notes: [{ fret, string: 1 }] }],
    }));
    const before = structuredClone(song),
      renderer = new IndependentNotationRenderer();
    const input = {
      song,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "std" as const,
      revision: 0,
    };
    const layout = renderer.render(input);
    expect(layout.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "separate-voice-staves",
          severity: "warning",
        }),
      ]),
    );
    const voices = layout.beats.filter((beat) => beat.selection.measure === 1);
    expect(voices.map((beat) => beat.selection.voice)).toEqual([0, 1, 2, 3]);
    expect(new Set(voices.map((beat) => beat.staff.y)).size).toBe(4);
    for (const beat of voices) {
      const note = beat.notes[0];
      expect(
        hitTestNotation(layout, note.bounds.x + 1, note.bounds.y + 1)
          ?.selection,
      ).toEqual(note.selection);
    }
    for (const fragment of layout.fragments)
      expect(renderer.fragment(fragment.id, 0)).toContain("<svg");
    const next = structuredClone(song);
    next.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 8;
    const changed = renderer.render({
      ...input,
      song: next,
      revision: 1,
      firstChangedMeasure: 0,
    });
    const fresh = new IndependentNotationRenderer();
    expect(changed.beats).toEqual(
      fresh.render({ ...input, song: next, revision: 1 }).beats,
    );
    expect(song).toEqual(before);
    fresh.destroy();
    renderer.destroy();
  });
  it("renders only requested SVG fragments with source geometry and escaped text", () => {
    const renderer = new IndependentNotationRenderer(),
      song = fixture();
    song.title = "<script>alert(1)</script>";
    song.parts[0].measures[0].voices[0].beats[0].text = {
      text: "<script>alert(1)</script>",
    };
    const layout = renderer.render({
      song,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab",
      revision: 1,
    });
    expect(layout.lineCount).toBeGreaterThan(1);
    expect(layout.beats).toHaveLength(64);
    const source = renderer.fragment(layout.fragments[0].id, 1)!;
    expect(source).toContain("<svg");
    expect(source).not.toContain("<script>");
    expect(renderer.fragment(layout.fragments[0].id, 2)).toBeUndefined();
    const beat = layout.beats[0],
      note = beat.notes[0];
    expect(
      hitTestNotation(layout, note.bounds.x + 2, note.bounds.y + 2)!.selection,
    ).toEqual(note.selection);
    expect(
      hitTestNotation(layout, beat.x, beat.staff.y + beat.staff.height)
        ?.selection.measure,
    ).toBe(0);
    renderer.destroy();
  });
  it("retains source coordinates across partial edits and differs only where content changes", () => {
    const renderer = new IndependentNotationRenderer(),
      song = fixture(40);
    const a = renderer.render({
      song,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab",
      revision: 1,
    });
    const updated = structuredClone(song);
    updated.parts[0].measures[35].voices[0].beats[0].notes[0].fret = 12;
    const b = renderer.render({
      song: updated,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab",
      revision: 2,
      firstChangedMeasure: 35,
    });
    expect(b.beats).toHaveLength(a.beats.length);
    expect(b.beats[0]).toEqual(a.beats[0]);
    const fresh = new IndependentNotationRenderer();
    const full = fresh.render({
      song: updated,
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab",
      revision: 2,
    });
    expect(b.beats).toEqual(full.beats);
    expect(b.lineCount).toBe(full.lineCount);
    fresh.destroy();
    expect(b.fragments.length).toBeGreaterThan(2);
    for (const f of b.fragments)
      expect(renderer.fragment(f.id, 2)).toContain("<svg");
    renderer.destroy();
  });
  it("requires the exact session/base revision for patches and retains unchanged source addresses", () => {
    const renderer = new IndependentNotationRenderer(),
      song = fixture();
    const input = {
      partId: 7,
      width: 900,
      scale: 1,
      notation: "tab" as const,
      session: "A",
      revision: 0,
    };
    renderer.render({ ...input, song });
    const patches = [
      {
        op: "replace" as const,
        path: [
          "parts",
          0,
          "measures",
          0,
          "voices",
          0,
          "beats",
          0,
          "notes",
          0,
          "fret",
        ],
        value: 12,
      },
    ];
    expect(() =>
      renderer.render({ ...input, revision: 2, baseRevision: 1, patches }),
    ).toThrow("NOTATION_SNAPSHOT_REQUIRED");
    expect(() =>
      renderer.render({
        ...input,
        session: "B",
        revision: 1,
        baseRevision: 0,
        patches,
      }),
    ).toThrow("NOTATION_SNAPSHOT_REQUIRED");
    const changed = renderer.render({
      ...input,
      revision: 1,
      baseRevision: 0,
      patches,
      firstChangedMeasure: 0,
    });
    expect(changed.beats[0].selection).toMatchObject({
      partId: 7,
      measure: 0,
      beat: 0,
    });
    expect(song.parts[0].measures[0].voices[0].beats[0].notes[0].fret).toBe(0);
    renderer.destroy();
  });
  it("ignores stale errors after a failed layout worker is replaced", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    class LayoutWorker extends EventTarget {
      postMessage = vi.fn();
      terminate = vi.fn();
    }
    const first = new LayoutWorker(), retry = new LayoutWorker();
    const workers = [first, retry];
    const view = new IndependentNotationView({
      container: document.querySelector("div")!, onContextSelection: vi.fn(), onSeek: vi.fn(),
      createWorker: () => workers.shift() as unknown as Worker,
    });
    const render = () => view.render(fixture(), 7, { scale: 1, notation: "tab", revision: 0 });
    try {
      const failed = expect(render()).rejects.toThrow("排版 Worker 失败");
      await vi.waitFor(() => expect(first.postMessage).toHaveBeenCalledOnce());
      first.dispatchEvent(new Event("error"));
      await failed;
      const second = render().catch(error => error.message);
      await vi.waitFor(() => expect(retry.postMessage).toHaveBeenCalledOnce());
      first.dispatchEvent(new Event("error"));
      expect(first.terminate).toHaveBeenCalledOnce();
      expect(retry.terminate).not.toHaveBeenCalled();
      const { id } = retry.postMessage.mock.calls[0][0];
      retry.dispatchEvent(new MessageEvent("message", { data: { id, error: "retry response" } }));
      expect(await second).toBe("retry response");
    } finally {
      view.destroy();
      dom.window.close();
    }
    expect(retry.terminate).toHaveBeenCalledOnce();
  });
  it("coalesces edits, transports every required patch and never publishes an older result", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    class ControlledWorker extends EventTarget {
      messages: { id: number; type: string; input: NotationRenderRequest }[] =
        [];
      renderer = new IndependentNotationRenderer();
      terminate = vi.fn();
      postMessage(message: (typeof this.messages)[number]) {
        this.messages.push(structuredClone(message));
      }
      complete(index: number) {
        const message = this.messages[index];
        this.dispatchEvent(
          new MessageEvent("message", {
            data: {
              id: message.id,
              result: this.renderer.render(message.input),
            },
          }),
        );
      }
    }
    const worker = new ControlledWorker();
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 900 });
    const view = new IndependentNotationView({
      container,
      onContextSelection: vi.fn(),
      onSeek: vi.fn(),
      createWorker: () => worker as unknown as Worker,
    });
    const song = fixture(),
      second = structuredClone(song),
      third = structuredClone(song);
    second.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 5;
    third.parts[0].measures[0].voices[0].beats[0].notes[0].fret = 7;
    const change = (revision: number, fret: number): ChangeSet => ({
      baseRevision: revision - 1,
      revision,
      changedPartIds: [7],
      changedMeasureIds: [],
      fromMeasure: 0,
      structureChanged: false,
      metadataChanged: false,
      layout: "measures",
      playback: true,
      documentPatches: [
        {
          op: "replace",
          path: [
            "parts",
            0,
            "measures",
            0,
            "voices",
            0,
            "beats",
            0,
            "notes",
            0,
            "fret",
          ],
          value: fret,
        },
      ],
    });
    const first = view.render(song, 7, {
      scale: 1,
      notation: "tab",
      revision: 0,
      session: "A",
    });
    const oldRejected = expect(first).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(worker.messages).toHaveLength(1));
    const middle = view.render(second, 7, {
      scale: 1,
      notation: "tab",
      revision: 1,
      session: "A",
      changes: change(1, 5),
    });
    const middleRejected = expect(middle).rejects.toMatchObject({
      name: "AbortError",
    });
    const latest = view.render(third, 7, {
      scale: 1,
      notation: "tab",
      revision: 2,
      session: "A",
      changes: change(2, 7),
    });
    worker.complete(0);
    await vi.waitFor(() => expect(worker.messages).toHaveLength(2));
    expect(view.shadow.querySelectorAll("[data-fragment]")).toHaveLength(0);
    expect(worker.messages[1].input.song).toBeUndefined();
    expect(worker.messages[1].input.baseRevision).toBe(0);
    expect(worker.messages[1].input.patches).toHaveLength(2);
    worker.complete(1);
    await Promise.all([oldRejected, middleRejected, latest]);
    expect(
      view.shadow.querySelectorAll("[data-fragment]").length,
    ).toBeGreaterThan(1);
    view.destroy();
    expect(worker.terminate).toHaveBeenCalledOnce();
    worker.renderer.destroy();
    dom.window.close();
  });
  it.each(["stale SVG", "stale error"])("retries a pending prefix after a revision change and ignores its %s", async stale => {
    const dom = new JSDOM("<div></div>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    class FragmentWorker extends EventTarget {
      messages: {
        id: number;
        type: string;
        input?: NotationRenderRequest;
        revision?: number;
      }[] = [];
      terminate() {}
      postMessage(message: (typeof this.messages)[number]) {
        this.messages.push(message);
      }
      reply(index: number, error?: string) {
        const message = this.messages[index];
        const result =
          message.type === "layout"
            ? {
                revision: message.input!.revision,
                width: 900,
                height: 100,
                musicFontSize: 36,
                lineCount: 1,
                fragments: [
                  {
                    id: "unchanged-prefix",
                    x: 0,
                    y: 0,
                    width: 980,
                    height: 100,
                    firstMeasure: 0,
                    lastMeasure: 0,
                  },
                ],
                beats: [],
                diagnostics: [],
              }
            : `<svg data-revision="${message.revision}"></svg>`;
        this.dispatchEvent(
          new MessageEvent("message", { data: { id: message.id, result, error } }),
        );
      }
    }
    const onError = vi.fn();
    const worker = new FragmentWorker(),
      view = new IndependentNotationView({
        onError,
        container: document.querySelector("div")!,
        onContextSelection: vi.fn(),
        onSeek: vi.fn(),
        createWorker: () => worker as unknown as Worker,
      });
    const song = fixture(1);
    const first = view.render(song, 7, {
      scale: 1,
      notation: "tab",
      revision: 0,
    });
    await vi.waitFor(() => expect(worker.messages).toHaveLength(1));
    worker.reply(0);
    await first;
    expect(view.shadow.querySelector<HTMLElement>(".independent-score")?.style.width).toBe("980px");
    expect(document.querySelector("div")?.style.getPropertyValue("--score-right-overflow")).toBe("80px");
    expect(worker.messages[1].type).toBe("fragment");
    const next = view.render(structuredClone(song), 7, {
      scale: 1,
      notation: "tab",
      revision: 1,
    });
    await vi.waitFor(() => expect(worker.messages).toHaveLength(3));
    worker.reply(2);
    await next;
    worker.reply(1, stale === "stale error" ? "expired request" : undefined);
    await vi.waitFor(() => expect(worker.messages).toHaveLength(4));
    expect(onError).not.toHaveBeenCalled();
    expect(view.shadow.querySelector("svg")).toBeNull();
    worker.reply(3);
    await vi.waitFor(() =>
      expect(
        view.shadow.querySelector("svg")?.getAttribute("data-revision"),
      ).toBe("1"),
    );
    view.destroy();
    expect(document.querySelector("div")?.style.getPropertyValue("--score-right-overflow")).toBe("");
    dom.window.close();
  });
  it("preserves the visible written-measure anchor when rows reflow", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("Worker", undefined);
    const viewport = document.querySelector("main")!,
      container = document.querySelector("div")!;
    let width = 900;
    Object.defineProperty(container, "clientWidth", { get: () => width });
    const rectangle = (top: number) => ({
      top,
      left: 0,
      bottom: top + 600,
      right: width,
      width,
      height: 600,
      x: 0,
      y: top,
      toJSON() {},
    });
    viewport.getBoundingClientRect = () => rectangle(0);
    const view = new IndependentNotationView({
      container,
      scrollContainer: viewport,
      onContextSelection: vi.fn(),
      onSeek: vi.fn(),
    });
    const body = view.shadow.querySelector<HTMLElement>(".independent-score")!;
    body.getBoundingClientRect = () => rectangle(-viewport.scrollTop);
    const song = fixture(40),
      renderer = new IndependentNotationRenderer();
    const original = renderer.render({
      song,
      partId: 7,
      width,
      scale: 1,
      notation: "tab",
      revision: 0,
    });
    await view.render(song, 7, { scale: 1, notation: "tab", revision: 0 });
    const anchor = original.beats.find(
      (beat) => beat.selection.measure === 16,
    )!;
    viewport.scrollTop = anchor.staff.y - 20;
    width = 700;
    const after = renderer.render({
      partId: 7,
      width,
      scale: 1,
      notation: "tab",
      revision: 0,
    });
    await view.render(song, 7, { scale: 1, notation: "tab", revision: 0 });
    const newAnchor = after.beats.find(
      (beat) => beat.selection.measure === 16,
    )!;
    expect(newAnchor.staff.y - viewport.scrollTop).toBeCloseTo(20, 5);
    view.destroy();
    renderer.destroy();
    dom.window.close();
  });
  it("bounds mounted fragments and releases old selection/playback fragments", async () => {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("Worker", undefined);
    let notify!: (
      entries: { target: Element; isIntersecting: boolean }[],
    ) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: typeof notify) {
          notify = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 900 });
    const view = new IndependentNotationView({
      container,
      scrollContainer: document.querySelector("main")!,
      onContextSelection: vi.fn(),
      onSeek: vi.fn(),
    });
    await view.render(fixture(100), 7, {
      scale: 1,
      notation: "tab",
      revision: 1,
    });
    const rows = [...view.shadow.querySelectorAll("[data-fragment]")];
    notify(
      rows.map((target, index) => ({ target, isIntersecting: index < 3 })),
    );
    await vi.waitFor(() =>
      expect(view.shadow.querySelectorAll("svg")).toHaveLength(3),
    );
    for (const measure of [20, 40, 60, 80]) {
      view.moveCursor({ partId: 7, measure, voice: 0, beat: 0, string: 0 });
      await vi.waitFor(() =>
        expect(view.shadow.querySelectorAll("svg")).toHaveLength(4),
      );
    }
    view.setContextSelection({ partId: 7, startMeasure: 99, endMeasure: 99 });
    await vi.waitFor(() =>
      expect(view.shadow.querySelectorAll("svg")).toHaveLength(5),
    );
    const selection = (measure: number) => ({ partId: 7, measure, voice: 0, beat: 0, string: 0 });
    const loop = { start: selection(40), end: selection(80) };
    view.moveCursor(selection(80), true, loop);
    const clears = rows.map(row => vi.spyOn(row, "replaceChildren"));
    const observer = new dom.window.MutationObserver(() => {});
    observer.observe(view.shadow, { subtree: true, attributes: true, attributeFilter: ["style"] });
    const clearCount = () => clears.reduce((sum, clear) => sum + clear.mock.calls.length, 0);
    for (let frame = 0; frame < 10; frame++)
      view.moveCursor(selection(80), true, { ...loop });
    expect({ clears: clearCount(), styles: observer.takeRecords().length }).toEqual({ clears: 0, styles: 0 });
    view.moveCursor({ ...selection(80), beat: 1 }, true, loop);
    const changed = new Set(observer.takeRecords().map(record => record.target));
    expect([...changed]).toEqual([view.shadow.querySelector("[data-cursor]")]);
    expect(clearCount()).toBe(0);
    observer.disconnect();
    // The newly visible playback row survives a cursor change. Only hiding
    // that row afterwards may evict its SVG.
    const playing = rows.slice(3).find(row => row.querySelector("svg"))!;
    notify([{ target: playing, isIntersecting: true }]);
    view.moveCursor(undefined);
    expect(clearCount()).toBe(0);
    notify([{ target: playing, isIntersecting: false }]);
    expect(clearCount()).toBe(1);
    view.setContextSelection(undefined);
    expect(clearCount()).toBe(2);
    expect(view.shadow.querySelectorAll("svg")).toHaveLength(3);
    view.destroy();
    expect(view.shadow.childNodes).toHaveLength(0);
    dom.window.close();
  });
});

describe("score context drag selection", () => {
  it("reuses measure geometry during a drag and rebuilds it when the layout changes", () => {
    const renderer = new IndependentNotationRenderer();
    const source = renderer.render({ song: fixture(48), partId: 7, width: 500, scale: 1, notation: "tab", revision: 0 });
    let reads = 0;
    const layout = { ...source, beats: source.beats.map(beat => ({
      ...beat, get selection() { reads++; return beat.selection; },
    })) };
    const selection = { partId: 7, startMeasure: 3, endMeasure: 5 };
    const original = contextSelectionRects(layout, selection);
    expect(original.length).toBeGreaterThan(0);
    reads = 0;
    for (let endMeasure = 4; endMeasure < 14; endMeasure++) {
      const range = { ...selection, endMeasure };
      expect(contextSelectionRects(layout, range)).toEqual(contextSelectionRects(source, range));
    }
    expect(reads).toBe(0);
    const moved = { ...layout, beats: layout.beats.map(beat => ({
      ...beat, staff: { ...beat.staff, y: beat.staff.y + 40 },
    })) };
    expect(contextSelectionRects(moved, selection)).toEqual(original.map(rect => ({ ...rect, y: rect.y + 40 })));
    renderer.destroy();
  });
  async function setupSelection(enabled = true) {
    const dom = new JSDOM("<main><div></div></main>");
    vi.stubGlobal("document", dom.window.document); vi.stubGlobal("window", dom.window); vi.stubGlobal("Worker", undefined);
    const container = document.querySelector("div")!;
    Object.defineProperty(container, "clientWidth", { value: 500 });
    const song = fixture(12);
    song.parts.push({ ...structuredClone(song.parts[0]), partId: 12, name: "Bass" });
    const renderer = new IndependentNotationRenderer();
    const options = { partId: 7, width: 500, scale: 1, notation: "tab" as const, revision: 0, scoreView: "full" as const };
    const layout = renderer.render({ song, ...options });
    const selected = vi.fn(), seek = vi.fn();
    const view = new IndependentNotationView({ container, contextSelection: enabled, onContextSelection: selected, onSeek: seek });
    await view.render(song, 7, options);
    const body = view.shadow.querySelector<HTMLElement>(".independent-score")!;
    const point = (partId: number, measure: number) => {
      const beat = layout.beats.find(beat => beat.selection.partId === partId && beat.selection.measure === measure)!;
      return { clientX: beat.x, clientY: beat.staff.y + beat.staff.height / 2 };
    };
    const pointer = (type: string, partId: number, measure: number, id = 1) => {
      const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...point(partId, measure) });
      Object.defineProperty(event, "pointerId", { value: id });
      body.dispatchEvent(event);
    };
    const close = () => { view.destroy(); renderer.destroy(); dom.window.close(); };
    return { dom, song, layout, selected, seek, view, body, pointer, point, close };
  }

  it("selects source measures across staff systems, locks the initial track and suppresses the release click", async () => {
    const { dom, song, selected, seek, view, body, pointer, point, close } = await setupSelection();
    const before = structuredClone(song);
    pointer("pointerdown", 7, 1);
    pointer("pointermove", 7, 8);
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 1, endMeasure: 8 });
    const regions = view.shadow.querySelectorAll(".score-context-range");
    expect(regions.length).toBeGreaterThan(1);
    pointer("pointermove", 12, 8);
    expect(selected.mock.lastCall![0].partId).toBe(7);
    pointer("pointerup", 12, 8);
    body.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, ...point(12, 8) }));
    expect(seek).not.toHaveBeenCalled();
    expect(song).toEqual(before);
    body.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, ...point(7, 0) }));
    expect(seek).toHaveBeenCalledOnce();
    close();
  });

  it("normalizes reverse dragging and ignores a second pointer", async () => {
    const { selected, pointer, close } = await setupSelection();
    pointer("pointerdown", 7, 8);
    pointer("pointermove", 7, 2, 2);
    expect(selected).not.toHaveBeenCalled();
    pointer("pointermove", 7, 2);
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 2, endMeasure: 8 });
    pointer("pointerup", 7, 2);
    close();
  });

  it("publishes only changed drag ranges and includes the release position between pointer moves", async () => {
    const { selected, pointer, close } = await setupSelection();
    pointer("pointerdown", 7, 8);
    for (let i = 0; i < 10; i++) pointer("pointermove", 7, 4);
    pointer("pointerup", 7, 2);
    expect(selected.mock.calls.map(([range]) => range)).toEqual([
      { partId: 7, startMeasure: 4, endMeasure: 8 },
      { partId: 7, startMeasure: 2, endMeasure: 8 },
    ]);
    close();
  });

  it.each(["pointercancel", "lostpointercapture"])("restores the previous reverse range on %s", async type => {
    const { dom, body, pointer, selected, seek, point, close } = await setupSelection();
    pointer("pointerdown", 7, 8);
    pointer("pointermove", 7, 4);
    pointer("pointerup", 7, 4);
    pointer("pointerdown", 7, 1);
    pointer("pointermove", 7, 3);
    pointer(type, 7, 3);
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 4, endMeasure: 8 });
    body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 3, endMeasure: 8 }, { measure: 3 });
    body.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, ...point(7, 2) }));
    expect(seek).toHaveBeenCalledOnce();
    close();
  });

  it("leaves modified and composing keys alone and clamps a padded track cursor to written bars", async () => {
    const { dom, body, selected, view, close } = await setupSelection();
    view.moveCursor({ partId: 7, measure: 22, voice: 0, beat: 0, string: 0 });
    const extend = (options: KeyboardEventInit) => body.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true, ...options }),
    );
    for (const option of [{ isComposing: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }])
      expect(extend(option)).toBe(true);
    expect(selected).not.toHaveBeenCalled();
    expect(extend({})).toBe(false);
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 10, endMeasure: 11 }, { measure: 10 });
    close();
  });

  it("keeps a plain click as playback navigation and passive previews free of selections", async () => {
    const { dom, selected, seek, pointer, point, body, close } = await setupSelection(false);
    pointer("pointerdown", 7, 1); pointer("pointermove", 7, 4); pointer("pointerup", 7, 4);
    expect(selected).not.toHaveBeenCalled();
    body.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, ...point(7, 1) }));
    expect(seek).toHaveBeenCalledWith(expect.objectContaining({ partId: 7, measure: 1 }));
    close();
  });

  it("extends selections by keyboard, clears on Escape and removes listeners on destroy", async () => {
    const { dom, selected, view, body, close } = await setupSelection();
    view.setContextSelection({ partId: 7, startMeasure: 3, endMeasure: 4 });
    body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true }));
    expect(selected).toHaveBeenLastCalledWith({ partId: 7, startMeasure: 3, endMeasure: 5 }, { measure: 5 });
    body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(selected).toHaveBeenLastCalledWith(undefined);
    expect(view.shadow.querySelectorAll(".score-context-range")).toHaveLength(0);
    view.destroy(); selected.mockClear();
    body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    expect(selected).not.toHaveBeenCalled();
    close();
  });

  it("reveals the moving endpoint when extending and shrinking across rows, including past the anchor", async () => {
    const { dom, view, layout, selected, body, close } = await setupSelection();
    const viewport = view.shadow.host;
    const height = 160;
    const bounds = (top: number) => new dom.window.DOMRect(0, top, 500, height);
    viewport.getBoundingClientRect = () => bounds(0);
    body.getBoundingClientRect = () => bounds(-viewport.scrollTop);
    const measureTop = (measure: number) => layout.beats.find(beat => beat.selection.partId === 7 && beat.selection.measure === measure)!.staff.y;
    const anchor = 4;
    expect(measureTop(10) - measureTop(anchor)).toBeGreaterThan(height);
    view.setContextSelection({ partId: 7, startMeasure: anchor, endMeasure: anchor }, true);
    const step = (key: string, focus: number) => {
      body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, shiftKey: true, bubbles: true }));
      expect(selected).toHaveBeenLastCalledWith({
        partId: 7, startMeasure: Math.min(anchor, focus), endMeasure: Math.max(anchor, focus),
      }, { measure: focus });
      expect(measureTop(focus) - viewport.scrollTop).toBeGreaterThanOrEqual(0);
      expect(measureTop(focus) - viewport.scrollTop).toBeLessThan(height);
    };
    for (let focus = anchor + 1; focus <= 10; focus++) step("ArrowRight", focus);
    for (let focus = 9; focus >= 0; focus--) step("ArrowUp", focus);
    step("ArrowLeft", 0);
    step("ArrowDown", 1);
    close();
  });
});
