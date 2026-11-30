import { z } from "zod";
import { ScoreDocumentSession, documentHash, drumString, isPitchedPart } from "@local-score/engine/document";
import type { RawBeat, SongDocument } from "@local-score/engine/model";
import type { DocumentIdentity, ScoreSelection, EditCommand, ChangeSet } from "@local-score/engine/core/types";
export { documentHash } from "@local-score/engine/document";

export interface ScoreSnapshot {
  song: SongDocument;
  identity?: DocumentIdentity;
  editorRevision: number;
  selection?: ScoreSelection;
}
export interface EditScope { partIds?: string[]; measureIds?: string[] }
const entityId = z.string().min(1).max(160);
const denominator = z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32), z.literal(64), z.literal(128)]);
const noteSchema = z.object({ fret: z.number().int().min(0).max(127).optional(), string: z.number().int().min(0).max(15).optional(), rest: z.boolean().optional(), velocity: z.number().int().min(1).max(127).optional(), tie: z.boolean().optional(), palmMute: z.boolean().optional(), letRing: z.boolean().optional(), staccato: z.boolean().optional(), ghost: z.boolean().optional(), dead: z.boolean().optional(), hp: z.boolean().optional(), vibrato: z.boolean().optional() }).strict();
const chordLabel = z.string().trim().max(64).regex(/^[^\r\n]*$/u);
const beatsSchema = z.array(z.object({ type: denominator, duration: z.tuple([z.number().int().positive().max(4096), z.number().int().positive().max(4096)]), notes: z.array(noteSchema).max(16), rest: z.boolean().optional(), dots: z.number().int().min(0).max(3).optional(), tuplet: z.literal(3).optional(), chord: z.object({ text: chordLabel.min(1) }).strict().optional() }).strict()).min(1).max(128);
export const AiEditOperationsSchema = z.object({ operations: z.array(z.discriminatedUnion("type", [
  z.object({ type: z.literal("setChord"), beatId: entityId, value: chordLabel }).strict(),
  z.object({ type: z.literal("setFret"), noteId: entityId, fret: z.number().int().min(0).max(127) }).strict(),
  z.object({ type: z.literal("setDuration"), beatId: entityId, denominator: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32), z.literal(64), z.literal(128)]) }).strict(),
  z.object({ type: z.literal("setTempo"), measureId: entityId, bpm: z.number().min(20).max(300) }).strict(),
  z.object({ type: z.literal("setTrackName"), partId: entityId, value: z.string().min(1).max(100) }).strict(),
  z.object({ type: z.literal("setVelocity"), noteId: entityId, velocity: z.number().int().min(1).max(127) }).strict(),
  z.object({ type: z.literal("replaceVoice"), voiceId: entityId, beats: beatsSchema }).strict(),
  z.object({ type: z.literal("addVoice"), measureId: entityId, beats: beatsSchema }).strict(),
  z.object({ type: z.literal("setTitle"), value: z.string().min(1).max(160) }).strict(),
])).max(256) }).strict();
export type AiEditOperations = z.infer<typeof AiEditOperationsSchema>;
export interface EditProposal {
  version: 1;
  baseRevision: number;
  baseHash: string;
  identityHash: string;
  scope: EditScope;
  operations: AiEditOperations;
}
const sessionFor = (snapshot: ScoreSnapshot) => {
  if (!Number.isSafeInteger(snapshot.editorRevision) || snapshot.editorRevision < 0) throw new Error("曲谱版本无效");
  const session = new ScoreDocumentSession(snapshot.song, 1, { identity: snapshot.identity, selection: snapshot.selection });
  session.revision = snapshot.editorRevision;
  return session;
};
export function createScoreSnapshot(song: SongDocument, editorRevision = 0): ScoreSnapshot & { identity: DocumentIdentity } {
  const session = sessionFor({ song, editorRevision });
  return { song: session.song, identity: session.identitySnapshot, editorRevision, selection: session.selection };
}
function targets(snapshot: ScoreSnapshot) {
  if (!snapshot.identity) throw new Error("AI 编辑需要已保存的稳定实体身份");
  const session = sessionFor(snapshot);
  const result = new Map<string, { selection: ScoreSelection; partId: string; measureId?: string; kind: "part" | "measure" | "voice" | "beat" | "note" }>();
  for (const part of snapshot.song.parts) {
    const identity = snapshot.identity.entities[part.partId];
    const base = { partId: part.partId, measure: 0, voice: 0, beat: 0, string: 0 };
    result.set(identity.id, { selection: base, partId: identity.id, kind: "part" });
    part.measures.forEach((measure, mi) => {
      const measureIdentity = identity.measures[mi];
      const shared = { partId: identity.id, measureId: measureIdentity.id };
      result.set(measureIdentity.id, { ...shared, selection: { ...base, measure: mi }, kind: "measure" });
      measure.voices.forEach((voice, vi) => {
        result.set(measureIdentity.voices[vi].id, { ...shared, selection: { ...base, measure: mi, voice: vi }, kind: "voice" });
        voice.beats.forEach((beat, bi) => {
        const beatIdentity = measureIdentity.voices[vi].beats[bi];
        const selection = { ...base, measure: mi, voice: vi, beat: bi };
        result.set(beatIdentity.id, { ...shared, selection, kind: "beat" });
        beat.notes.forEach((note, ni) => {
          if (note.rest) return;
          result.set(beatIdentity.notes[ni], { ...shared, selection: { ...selection, string: part.instrumentId === 1024 ? drumString(note.fret!, true) : note.string ?? 0, ...(isPitchedPart(part) ? { note: ni } : {}) }, kind: "note" });
        });
      }); });
    });
  }
  return { session, result };
}
function checkedScope(scope: EditScope, map: ReturnType<typeof targets>["result"]): EditScope {
  const value = { partIds: [...new Set(scope.partIds ?? [])], measureIds: [...new Set(scope.measureIds ?? [])] };
  for (const id of value.partIds) if (map.get(id)?.kind !== "part") throw new Error("限定音轨已失效");
  for (const id of value.measureIds) {
    const target = map.get(id);
    if (target?.kind !== "measure" || (value.partIds.length && !value.partIds.includes(target.partId))) throw new Error("限定小节不属于指定音轨");
  }
  return value;
}
export function createEditContext(snapshot: ScoreSnapshot, scope: EditScope = {}) {
  const { result } = targets(snapshot);
  const allowed = checkedScope(scope, result);
  const included = (target: { partId: string; measureId?: string }) => (!allowed.partIds!.length || allowed.partIds!.includes(target.partId)) && (!allowed.measureIds!.length || (!!target.measureId && allowed.measureIds!.includes(target.measureId)));
  return {
    baseRevision: snapshot.editorRevision, baseHash: documentHash(snapshot.song), scope: allowed,
    title: snapshot.song.title,
    overview: snapshot.song.parts.map((part) => ({ id: snapshot.identity!.entities[part.partId].id, name: part.name, instrumentId: part.instrumentId, measures: part.measures.length, tempos: part.automations?.tempo ?? part.automations?.tempos ?? [], sections: part.measures.flatMap((measure, index) => measure.marker ? [{ number: index + 1, marker: measure.marker.text }] : []) })),
    parts: snapshot.song.parts.flatMap((part) => {
      const identity = snapshot.identity!.entities[part.partId];
      if (allowed.partIds!.length && !allowed.partIds!.includes(identity.id)) return [];
      return [{ id: identity.id, name: part.name, instrumentId: part.instrumentId, tuning: part.tuning,
        measures: part.measures.flatMap((measure, index) => {
          const id = identity.measures[index].id;
          const editable = included({ partId: identity.id, measureId: id });
          const adjacent = [index - 1, index + 1].some((near) => { const item = identity.measures[near]; return item && included({ partId: identity.id, measureId: item.id }); });
          return editable || adjacent ? [{ id, number: index + 1, readOnly: !editable, music: measure, identity: identity.measures[index] }] : [];
        }) }];
    }),
  };
}
export function createEditProposal(input: { snapshot: ScoreSnapshot; scope?: EditScope; operations: AiEditOperations }): EditProposal {
  const { result } = targets(input.snapshot);
  return { version: 1, baseRevision: input.snapshot.editorRevision, baseHash: documentHash(input.snapshot.song), identityHash: documentHash(input.snapshot.identity), scope: checkedScope(input.scope ?? {}, result), operations: AiEditOperationsSchema.parse(input.operations) };
}
export function applyEditProposal(snapshot: ScoreSnapshot, proposal: EditProposal) {
  if (proposal.version !== 1 || proposal.baseRevision !== snapshot.editorRevision || proposal.baseHash !== documentHash(snapshot.song) || proposal.identityHash !== documentHash(snapshot.identity)) throw new Error("曲谱已变化，请基于当前版本重新生成建议");
  const { session, result } = targets(snapshot);
  const scope = checkedScope(proposal.scope, result);
  const operations = AiEditOperationsSchema.parse(proposal.operations);
  const entries: { selection: ScoreSelection; command: Exclude<EditCommand, { type: "restore" | "replaceDocument" }> }[] = [];
  const voiceChanges = new Map<string, boolean>();
  for (const operation of operations.operations) {
    if (operation.type === "setTitle") {
      if (scope.partIds!.length || scope.measureIds!.length) throw new Error("局部编辑不能修改作品标题");
      entries.push({ selection: session.selection, command: { type: "text", field: "title", value: operation.value } });
      continue;
    }
    const id = "noteId" in operation ? operation.noteId : "beatId" in operation ? operation.beatId : "measureId" in operation ? operation.measureId : "voiceId" in operation ? operation.voiceId : operation.partId;
    const target = result.get(id);
    const kind = operation.type === "setFret" || operation.type === "setVelocity" ? "note" : "beatId" in operation ? "beat" : operation.type === "setTempo" || operation.type === "addVoice" ? "measure" : operation.type === "replaceVoice" ? "voice" : "part";
    if (!target || target.kind !== kind) throw new Error("编辑实体不存在或类型错误");
    if (operation.type === "setFret" && snapshot.song.parts.find((part) => part.partId === target.selection.partId)?.instrumentId === 1024) throw new Error("鼓音符不能使用旋律音高操作，请描述鼓件与节奏并替换所选小节的鼓声部");
    if ((scope.partIds!.length && !scope.partIds!.includes(target.partId)) || (scope.measureIds!.length && (!target.measureId || !scope.measureIds!.includes(target.measureId)))) throw new Error("编辑超出用户选择的范围");
    if (operation.type === "setTempo" && (scope.partIds!.length || scope.measureIds!.length)) throw new Error("速度修改影响后续全谱，需选择整首作品");
    if (["setFret", "setVelocity", "setDuration", "setChord", "replaceVoice"].includes(operation.type)) {
      const key = `${target.selection.partId}/${target.selection.measure}/${target.selection.voice}`;
      const replaces = operation.type === "replaceVoice";
      if (voiceChanges.get(key) || (replaces && voiceChanges.has(key))) throw new Error("同一建议不能替换声部后再引用其旧音符，请将修改合并到替换内容");
      voiceChanges.set(key, replaces);
    }
    const command: Exclude<EditCommand, { type: "restore" | "replaceDocument" }> = operation.type === "setFret" ? { type: "fret", fret: operation.fret }
      : operation.type === "setVelocity" ? { type: "velocity", velocity: operation.velocity }
      : operation.type === "setChord" ? { type: "chord", value: operation.value }
      : operation.type === "replaceVoice" ? { type: "replaceVoice", beats: operation.beats as RawBeat[] }
      : operation.type === "addVoice" ? { type: "addVoiceContent", beats: operation.beats as RawBeat[] }
      : operation.type === "setDuration" ? { type: "duration", denominator: operation.denominator }
      : operation.type === "setTempo" ? { type: "tempo", bpm: operation.bpm }
      : { type: "text", field: "track", value: operation.value };
    entries.push({ selection: target.selection, command });
  }
  session.applyTransaction(entries);
  for (const id of session.lastChange?.changedMeasureIds ?? []) {
    const target = result.get(id);
    if (!target || (scope.partIds!.length && !scope.partIds!.includes(target.partId)) || (scope.measureIds!.length && !scope.measureIds!.includes(id))) throw new Error("连音或关联更新超出选择范围，请扩大范围后重试");
  }
  return {
    snapshot: { song: session.song, identity: session.identitySnapshot, editorRevision: session.revision, selection: session.selection } satisfies ScoreSnapshot,
    changeSet: session.lastChange as ChangeSet | undefined,
    undo: snapshot,
  };
}
export function applyAiEdit(snapshot: ScoreSnapshot, scope: EditScope, operations: AiEditOperations, base: { baseRevision: number; baseHash: string }) {
  const proposal = createEditProposal({ snapshot, scope, operations });
  return applyEditProposal(snapshot, { ...proposal, ...base });
}
export const applyTransaction = applyEditProposal;
