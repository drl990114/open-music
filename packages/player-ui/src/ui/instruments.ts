/** General MIDI program families, shared by the track menu and its trigger. */
export type InstrumentKind =
  | "guitar"
  | "electric-guitar"
  | "acoustic-bass"
  | "bass"
  | "drums"
  | "piano"
  | "strings"
  | "wind"
  | "synth";
export function instrumentInfo(program: number): {
  kind: InstrumentKind;
  label: string;
} {
  if (program >= 128) return { kind: "drums", label: "鼓组" };
  if (program >= 24 && program <= 31)
    return {
      kind: program <= 25 ? "guitar" : "electric-guitar",
      label: [
        "木吉他 · 尼龙弦",
        "木吉他 · 钢弦",
        "爵士电吉他",
        "清音电吉他",
        "闷音电吉他",
        "过载电吉他",
        "失真电吉他",
        "吉他泛音",
      ][program - 24],
    };
  if (program === 32) return { kind: "acoustic-bass", label: "原声贝斯" };
  if (program >= 33 && program <= 37)
    return { kind: "bass", label: program === 35 ? "无品贝斯" : "电贝斯" };
  if (program === 38 || program === 39)
    return { kind: "synth", label: "合成贝斯" };
  if (program >= 40 && program <= 55)
    return { kind: "strings", label: program >= 48 ? "弦乐合奏" : "弦乐" };
  if (program >= 56 && program <= 79)
    return {
      kind: "wind",
      label: program >= 64 && program <= 67 ? "萨克斯" : "管乐",
    };
  if (program >= 80 && program <= 103)
    return { kind: "synth", label: "合成器" };
  if (program >= 16 && program <= 23) return { kind: "piano", label: "风琴" };
  if (program >= 0 && program <= 7)
    return { kind: "piano", label: program <= 3 ? "钢琴" : "电钢琴" };
  return { kind: "synth", label: "其他乐器" };
}

// Original 48 px artwork. Keep instrument construction legible at the 38 px
// transport size: acoustic soundholes, electric pickups and the bass's long neck.
const paths: Record<InstrumentKind, string> = {
  guitar:
    '<g transform="rotate(30 24 24)"><path d="M21.5 23c-3-4-8-1-6.5 4 1 4-3 4-3 9 0 6 5 9 12 9s12-3 12-9c0-5-4-5-3-9 1.5-5-3.5-8-6.5-4"/><path d="M21.5 27V12h5v15M21 3h6v9h-6zM18.5 5h2m-2 4h2m7-4h2m-2 4h2"/><circle cx="24" cy="31.5" r="3.8"/><path d="M20 39h8M24 12v15"/><path d="M23 35.5V39m2-3.5V39" stroke-width="1"/></g>',
  "electric-guitar":
    '<g transform="rotate(30 24 24)"><path d="M21.5 24c-5 4-3-4-5-5-4 2-2 7-4 10-4 5-2 11 3 14s12 1 16-3c4-4 3-9-1-11-3-1 1-6-1-7-2 0-2 6-4 3"/><path d="M21.5 30V12h4v18M21.5 12 20 5l7-2v6l-1.5 3M18.5 6H20m-1 3h2m6-4h2m-2 3h2"/><path d="M20 30h8m-8 5h8m-7 5h6" stroke-width="2.8"/><path d="M23.5 13v25" stroke-width=".9"/><circle cx="30" cy="35" r="1" fill="currentColor" stroke="none"/><path d="m28 38 2 2"/></g>',
  "acoustic-bass":
    '<path d="M22 19c-5 1-8 4-6 8 3 2 3 5 0 7-4 6-1 10 8 10s12-4 8-10c-3-2-3-5 0-7 2-4-1-7-6-8M22 4h4v7h-4zM22.5 11v25m3-25v25M19 6h3m4 0h3M20 37h8m-4 7v3"/><path d="M19 27c3-1 3 2 1 4s-1 4 1 3m8-7c-3-1-3 2-1 4s1 4-1 3" stroke-width="1.3"/>',
  bass: '<g transform="rotate(26 24 24)"><path d="M22 28c-4 3-3-5-3-8-5 2-3 7-4 10-4 4-3 10 2 13s11 1 15-3c4-5-1-10-3-12-2-2 1-4 0-5-3 0-2 7-4 5"/><path d="M22 33V11h3v22M22 11l-1-7 6-2v5l-2 4M19 4h2m-2 3h2m-1 3h2m-1 3h1"/><path d="M20 32h5m-1 4h5m-8 5h7" stroke-width="2.6"/><path d="M23 12v28m1-28v28" stroke-width=".7"/><circle cx="30" cy="34" r="1" fill="currentColor" stroke="none"/><circle cx="30" cy="38" r="1" fill="currentColor" stroke="none"/></g>',
  drums:
    '<circle cx="25" cy="32" r="11"/><circle cx="25" cy="32" r="7"/><path d="m18 41-2 4m16-4 2 4M7 13v27m-4 4 4-4 4 4m30-24v20m-4 4 4-4 4 4M2 13c2-4 8-4 10 0Zm34 7c2-4 8-4 10 0Z"/><rect x="14" y="13" width="10" height="8" rx="2"/><rect x="26" y="11" width="10" height="9" rx="2"/><path d="m18 5 10 6m4-7-9 9"/>',
  piano:
    '<rect x="3" y="12" width="42" height="29" rx="3"/><path d="M10 24v17m7-17v17m7-17v17m7-17v17m7-17v17M4 7h40"/><path fill="currentColor" d="M8 13h4v12H8zm7 0h4v12h-4zm14 0h4v12h-4zm7 0h4v12h-4z"/>',
  strings:
    '<path d="m26 3 5 2-3 9c-6 1-8 4-7 8-6-2-9 3-4 7-11 10-6 18 2 16 6-1 9-7 9-12-6-2-4-7 1-6-3-4-1-7 3-9l-5-3Z"/><path d="m19 36 9-29m9 2-5 36M16 32l9 3"/>',
  wind: '<path d="M27 4h10v5h-6v21c0 16-21 17-22 3l-1-10 13-5-2 14c0 5 5 5 5 0V9c0-3 1-5 3-5Z"/><path d="m8 23 13-5M28 13h6m-6 6h6m-6 6h6M6 23l2 5"/>',
  synth:
    '<rect x="3" y="10" width="42" height="30" rx="4"/><path d="M4 25h40M11 26v14m9-14v14m9-14v14m8-14v14"/><circle cx="12" cy="18" r="2"/><circle cx="21" cy="18" r="2"/><path d="M30 17h8m-8 4h5"/>',
};
export function instrumentIcon(program: number, className = "") {
  const { kind } = instrumentInfo(program);
  return `<svg class="instrument-art ${className}" data-instrument="${kind}" viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[kind]}</svg>`;
}
