import type { ScoreContextSelection } from "../sdk-types.ts";
import type { NotationBeatGeometry, NotationLayout, NotationRect } from "./notation-renderer.ts";

// Layouts are snapshots. A resize produces new geometry even when the score
// revision is unchanged, and old snapshots should not be retained by the index.
const byLayout = new WeakMap<NotationLayout, Map<number, NotationBeatGeometry[][]>>();

/** One representative beat for each staff of each source measure. */
export function measureStaves(layout: NotationLayout, partId: number) {
  let parts = byLayout.get(layout);
  if (!parts) {
    parts = new Map();
    for (const beat of layout.beats) {
      const { selection, staff } = beat;
      let measures = parts.get(selection.partId);
      if (!measures) {
        measures = [];
        parts.set(selection.partId, measures);
      }
      const staves = measures[selection.measure] ??= [];
      if (!staves.some(({ staff: s }) =>
        s.x === staff.x && s.y === staff.y && s.width === staff.width && s.height === staff.height
      )) staves.push(beat);
    }
    byLayout.set(layout, parts);
  }
  return parts.get(partId) ?? [];
}

/** Keep a drag on the original instrument, excluding padded display-only bars. */
export function nearestMeasure(layout: NotationLayout, partId: number, count: number, x: number, y: number) {
  const measures = measureStaves(layout, partId);
  let distance = Infinity, nearest: number | undefined;
  for (let i = 0; i < Math.min(count, measures.length); i++) {
    for (const { staff } of measures[i] ?? []) {
      const dy = Math.max(staff.y - y, 0, y - staff.y - staff.height);
      const dx = Math.max(staff.x - x, 0, x - staff.x - staff.width);
      const score = dy * 1000 + dx;
      if (score < distance) {
        nearest = i;
        distance = score;
        if (!distance) return nearest;
      }
    }
  }
  return nearest;
}

/** Merge selected source bar rectangles per staff line, including grand staves. */
export function contextSelectionRects(layout: NotationLayout, selection: ScoreContextSelection) {
  const measures = measureStaves(layout, selection.partId);
  const rows = new Map<string, NotationRect>();
  const last = Math.min(selection.endMeasure, measures.length - 1);
  for (let i = Math.max(0, selection.startMeasure); i <= last; i++) {
    for (const { staff } of measures[i] ?? []) {
      const key = `${staff.y}/${staff.height}`;
      const row = rows.get(key);
      if (!row) rows.set(key, { ...staff });
      else {
        const end = Math.max(row.x + row.width, staff.x + staff.width);
        row.x = Math.min(row.x, staff.x);
        row.width = end - row.x;
      }
    }
  }
  return [...rows.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}
