import Chord from "@tonaljs/chord";
import * as Note from "@tonaljs/note";
import * as Interval from "@tonaljs/interval";
import type { SongDocument } from "@local-score/engine/model";
import { compileAlphaTex } from "./exporter.ts";
import { compositionKey } from "./key.ts";
import {
  phraseStart,
  validateBlueprint,
  validateSelection,
  type Blueprint,
  type CompositionPlan,
  type CompositionRequest,
  type TrackDraft,
  type TrackSpec,
  type ReviewIssue,
} from "./schema.ts";

const quote = (value: string) => JSON.stringify(value.replace(/[\r\n]/g, " "));
const draftKey = (draft: Pick<TrackDraft, "trackId" | "phraseId">) =>
  `${draft.trackId}/${draft.phraseId}`;
export { draftKey };

function trackHeader(track: TrackSpec) {
  return [
    `\\track ${quote(track.name)} { instrument ${track.instrumentId === 1024 ? "percussion" : track.instrumentId} }`,
    `\\staff { score${track.tuning ? " tabs" : ""} }`,
    ...(track.tuning
      ? [`\\tuning (${track.tuning.map((p) => Note.fromMidi(p)).join(" ")})`]
      : []),
    ...(track.instrumentId === 1024 ? ["\\articulation defaults"] : []),
  ].join("\n");
}

function assertBarBody(bar: string) {
  // Do not reject drum names or textual annotations that contain punctuation.
  const tokens = bar.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if (/[\\|]/.test(tokens) || /\/\/|\/\*|\binstrument\b/i.test(tokens))
    throw new Error(
      "片段只能包含单小节音符主体，不能声明时间线、乐器或小节分隔符",
    );
}

function sourceFor(plan: Blueprint, drafts: TrackDraft[]) {
  const key = compositionKey(plan.key);
  const byKey = new Map<string, TrackDraft>();
  for (const draft of drafts) {
    if (byKey.has(draftKey(draft)))
      throw new Error(`片段重复: ${draftKey(draft)}`);
    if (
      !plan.tracks.some((t) => t.id === draft.trackId) ||
      !plan.phrases.some((p) => p.id === draft.phraseId)
    )
      throw new Error(`片段引用无效: ${draftKey(draft)}`);
    byKey.set(draftKey(draft), draft);
  }
  const tracks = plan.tracks.map((track, trackIndex) => {
    const bars = plan.phrases.flatMap((phrase) => {
      const fragment = byKey.get(`${track.id}/${phrase.id}`);
      if (!fragment || fragment.bars.length !== phrase.bars.length)
        throw new Error(`${track.id}/${phrase.id}: 缺少片段或小节数与计划不符`);
      return phrase.bars.map((bar, index) => {
        const body = fragment.bars[index];
        assertBarBody(body);
        // Explicit duration state at each bar prevents alphaTex's inherited
        // rhythm from changing when phrases are validated or assembled alone.
        const timing =
          trackIndex === 0
            ? `\\ts (${bar.signature.join(" ")})\n\\tempo ${bar.bpm}\n${index === 0 ? `\\section ${quote(phrase.section)}\n` : ""}`
            : "";
        return `${timing}:4 ${body}`;
      });
    });
    return `${trackHeader(track)}\n\\ks ${key.alphaTex}\n${bars.join(" |\n")}`;
  });
  return `\\title ${quote(plan.title)}\n\\artist "AI 原创器乐"\n${tracks.join("\n\n")}\n`;
}

function assertCompiled(
  plan: Blueprint,
  compiled: ReturnType<typeof compileAlphaTex>,
) {
  const bars = plan.phrases.flatMap((p) => p.bars);
  const key = compositionKey(plan.key);
  if (
    compiled.song.parts.length !== plan.tracks.length ||
    compiled.score.masterBars.length !== bars.length
  )
    throw new Error("解析后的声部或小节数量与计划不符");
  let tempo = compiled.score.tempo;
  compiled.score.masterBars.forEach((bar, index) => {
    for (const automation of bar.tempoAutomations) {
      if (automation.ratioPosition !== 0)
        throw new Error("片段不能修改小节中途的速度");
      tempo = automation.value;
    }
    const expected = bars[index];
    if (
      bar.timeSignatureNumerator !== expected.signature[0] ||
      bar.timeSignatureDenominator !== expected.signature[1] ||
      tempo !== expected.bpm
    )
      throw new Error(`第 ${index + 1} 小节时间线与计划不符`);
  });
  compiled.song.parts.forEach((part, index) => {
    const track = plan.tracks[index];
    if (
      part.instrumentId !== track.instrumentId ||
      JSON.stringify(part.tuning) !== JSON.stringify(track.tuning ?? [0])
    )
      throw new Error(`${track.id}: 乐器或调弦与计划不符`);
    for (const [barIndex, bar] of part.measures.entries()) {
      if (bar.keySignature?.accidentalCount !== key.accidentalCount || bar.keySignature.mode !== key.mode)
        throw new Error(`${track.id}: 第 ${barIndex + 1} 小节调号与计划不符`);
      if (!bar.voices.some((v) => v.beats.length))
        throw new Error(`${track.id}: 第 ${barIndex + 1} 小节缺少音符或休止`);
      for (const voice of bar.voices)
        for (const beat of voice.beats)
          for (const note of beat.notes) {
            if (beat.rest || note.rest) continue;
            const pitch =
              (note.fret ?? 0) + (part.tuning?.[note.string ?? 0] ?? 0);
            if (pitch < track.range[0] || pitch > track.range[1])
              throw new Error(
                `${track.id}: 第 ${barIndex + 1} 小节音高 ${pitch} 超出计划音域 ${track.range.join("–")}`,
              );
          }
    }
  });
}

export function validateFragment(
  plan: Blueprint,
  fragment: TrackDraft,
  requireSound = false,
) {
  const track = plan.tracks.find((t) => t.id === fragment.trackId);
  const phrase = plan.phrases.find((p) => p.id === fragment.phraseId);
  if (!track || !phrase) throw new Error("片段引用未知声部或乐句");
  const subset = { ...plan, tracks: [track], phrases: [phrase] };
  const source = sourceFor(subset, [fragment]);
  const compiled = compileAlphaTex(source, { allowSilence: !requireSound });
  assertCompiled(subset, compiled);
  return compiled.song.parts[0];
}

export function assembleComposition(
  plan: CompositionPlan,
  drafts: TrackDraft[],
  request?: CompositionRequest,
) {
  validateBlueprint(plan, request);
  validateSelection(plan, plan.development);
  validateFragment(plan, plan.theme.fragment, true);
  const source = sourceFor(plan, drafts);
  const compiled = compileAlphaTex(source);
  assertCompiled(plan, compiled);
  if (
    request &&
    Math.abs(compiled.report.durationSeconds - request.durationSeconds) >
      Math.max(2, request.durationSeconds * 0.05)
  )
    throw new Error("导出 MIDI 实测时长与目标不符");
  return { source, ...compiled };
}

/** Literal equality outside approved bars makes local repairs reviewable. */
export function applyScopedRepair(
  plan: Blueprint,
  original: TrackDraft,
  replacement: TrackDraft,
  issues: ReviewIssue[],
) {
  if (
    draftKey(original) !== draftKey(replacement) ||
    original.bars.length !== replacement.bars.length
  )
    throw new Error("修订不能改变目标片段或小节数量");
  const allowed = new Set<number>();
  for (const issue of issues) {
    if (
      issue.trackId !== original.trackId ||
      issue.phraseId !== original.phraseId ||
      issue.severity !== "revise"
    )
      throw new Error("修订引用目标范围之外的问题");
    for (let bar = issue.startBar; bar <= issue.endBar; bar++) allowed.add(bar);
  }
  const start = phraseStart(plan, original.phraseId);
  original.bars.forEach((bar, index) => {
    if (!allowed.has(start + index) && bar !== replacement.bars[index])
      throw new Error(`修订修改了未授权的第 ${start + index} 小节`);
  });
  validateFragment(plan, replacement);
  return replacement;
}

/** Evidence, not an aesthetic score. Chromatic notes and ostinatos are allowed. */
export function analyzeEnsemble(plan: Blueprint, song: SongDocument) {
  const timeline = plan.phrases.flatMap((p) => p.bars);
  return song.parts.map((part, partIndex) => ({
    trackId: plan.tracks[partIndex].id,
    bars: part.measures.map((measure, barIndex) => {
      const notes = measure.voices.flatMap((v) =>
        v.beats.flatMap((b) =>
          b.rest
            ? []
            : b.notes
                .filter((n) => !n.rest)
                .map((n) => ({
                  pitch: (n.fret ?? 0) + (part.tuning?.[n.string ?? 0] ?? 0),
                  duration: b.duration,
                  tied: !!n.tie,
                })),
        ),
      );
      const chord = Chord.get(timeline[barIndex].harmony);
      const chordClasses = chord.notes.map((n) => Note.chroma(n));
      return {
        bar: barIndex + 1,
        pitches: notes.map((n) => n.pitch),
        intervals:
          part.instrumentId === 1024
            ? []
            : notes
                .slice(1)
                .map((n, i) =>
                  Interval.fromSemitones(n.pitch - notes[i].pitch),
                ),
        attacks: notes.filter((n) => !n.tied).length,
        restBeats: measure.voices
          .flatMap((v) => v.beats)
          .filter((b) => b.rest || b.notes.every((n) => n.rest)).length,
        span: notes.length
          ? Math.max(...notes.map((n) => n.pitch)) -
            Math.min(...notes.map((n) => n.pitch))
          : 0,
        // null means the harmony is descriptive/unrecognized, not invalid.
        nonChordPitches:
          part.instrumentId === 1024 || chord.empty
            ? null
            : [
                ...new Set(
                  notes
                    .map((n) => n.pitch)
                    .filter((p) => !chordClasses.includes(p % 12)),
                ),
              ],
      };
    }),
  }));
}

export function assertRevisionScope(
  before: SongDocument,
  after: SongDocument,
  scope: Array<{ partId: number; startBar: number; endBar: number }>,
) {
  if (
    !scope.length ||
    scope.some(
      (s) =>
        !Number.isInteger(s.partId) ||
        !Number.isInteger(s.startBar) ||
        !Number.isInteger(s.endBar) ||
        s.startBar < 1 ||
        s.endBar < s.startBar,
    )
  )
    throw new Error("修订范围无效");
  if (
    scope.some(
      (s) =>
        !before.parts.some(
          (p) => p.partId === s.partId && s.endBar <= p.measures.length,
        ),
    )
  )
    throw new Error("修订范围超出已有声部或小节");
  if (before.parts.length !== after.parts.length)
    throw new Error("修订不能增减声部");
  const { parts: _beforeParts, warnings: _beforeWarnings, ...oldSong } = before;
  const { parts: _afterParts, warnings: _afterWarnings, ...newSong } = after;
  if (JSON.stringify(oldSong) !== JSON.stringify(newSong))
    throw new Error("修订改变了曲谱信息");
  for (const old of before.parts) {
    const next = after.parts.find((p) => p.partId === old.partId);
    if (!next || old.measures.length !== next.measures.length)
      throw new Error("修订不能增减小节或改变声部 ID");
    const { measures: a, ...oldMeta } = old;
    const { measures: b, ...newMeta } = next;
    if (JSON.stringify(oldMeta) !== JSON.stringify(newMeta))
      throw new Error("修订改变了声部设定或时间线");
    a.forEach((bar, index) => {
      if (
        !scope.some(
          (s) =>
            s.partId === old.partId &&
            index + 1 >= s.startBar &&
            index + 1 <= s.endBar,
        ) &&
        JSON.stringify(bar) !== JSON.stringify(b[index])
      )
        throw new Error(
          `修订改变了范围外的声部 ${old.partId} / 第 ${index + 1} 小节`,
        );
    });
  }
}
