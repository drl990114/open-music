import { z } from "zod";
import { compositionKey } from "./key.ts";
import { MUSIC_STYLES, getSelectedInstrumentProfile } from "./presets.ts";

const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const text = z.string().min(1).max(2000);
const pitch = z.number().int().min(0).max(127);
export const MusicStyleIdSchema = z.enum(MUSIC_STYLES.map(style => style.id));
export const CompositionRequestSchema = z.object({
  brief: z.string().trim().min(1).max(8000),
  // Optional for checkpoints written before project constraints were separate.
  constraints: z.string().max(16000).optional(),
  durationSeconds: z.number().min(2).max(1200).default(180),
  instruments: z.array(z.string().trim().min(1).max(100)).max(16)
    .refine(values => new Set(values).size === values.length, "乐器列表不能重复")
    .default([]),
  // Omitted in older requests/checkpoints; preserve their original brief.
  styleId: MusicStyleIdSchema.optional(),
  difficulty: z
    .enum(["easy", "intermediate", "advanced"])
    .default("intermediate"),
});
export type CompositionRequest = z.infer<typeof CompositionRequestSchema>;

export const TrackSpecSchema = z.object({
  id,
  name: z.string().min(1).max(100),
  instrumentId: z
    .number()
    .int()
    .refine((n) => (n >= 0 && n <= 127) || n === 1024),
  role: text,
  tuning: z.array(pitch).min(2).max(12).nullable(),
  range: z.tuple([pitch, pitch]),
  dependsOn: z.array(id).max(15),
});
export type TrackSpec = z.infer<typeof TrackSpecSchema>;
export const BarPlanSchema = z.object({
  signature: z.tuple([
    z.number().int().min(1).max(32),
    z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)]),
  ]),
  bpm: z.number().min(20).max(300),
  harmony: text,
});
export const PhraseSchema = z.object({
  id,
  section: z.string().min(1).max(100),
  bars: z.array(BarPlanSchema).min(1).max(8),
  intent: text,
  transition: text,
  groove: text,
  energy: z.number().min(0).max(1),
  roles: z
    .array(z.object({ trackId: id, instruction: text }))
    .min(1)
    .max(16),
});
export type Phrase = z.infer<typeof PhraseSchema>;
export const BlueprintSchema = z.object({
  title: z.string().min(1).max(160),
  key: z.union([
    z.object({ tonic: z.string().regex(/^[A-Ga-g][#b♯♭]?$/), mode: z.enum(["major", "minor"]) }),
    z.string().min(1).max(80),
  ]),
  concept: text,
  tracks: z.array(TrackSpecSchema).min(1).max(16),
  phrases: z.array(PhraseSchema).min(1).max(64),
});
export type Blueprint = z.infer<typeof BlueprintSchema>;

// Each entry is one bar body. Timeline and instrument declarations are owned
// by the compiler, while alphaTab remains the notation/effect parser.
export const TrackDraftSchema = z.object({
  trackId: id,
  phraseId: id,
  bars: z.array(z.string().trim().min(1).max(16000)).min(1).max(8),
});
export type TrackDraft = z.infer<typeof TrackDraftSchema>;
export const ThemeCandidateSchema = z.object({
  id,
  intent: text,
  fragment: TrackDraftSchema,
});
export type ThemeCandidate = z.infer<typeof ThemeCandidateSchema>;
export const ThemeCandidatesSchema = z.object({
  candidates: z.array(ThemeCandidateSchema).length(2),
});
export const ThemeSelectionSchema = z.object({
  candidateId: id,
  reason: text,
  development: z
    .array(z.object({ phraseId: id, treatment: text }))
    .min(1)
    .max(64),
});
export const CompositionPlanSchema = BlueprintSchema.extend({
  version: z.literal(1),
  theme: ThemeCandidateSchema,
  selectionReason: text,
  development: ThemeSelectionSchema.shape.development,
});
export type CompositionPlan = z.infer<typeof CompositionPlanSchema>;
export const ReviewIssueSchema = z.object({
  trackId: id,
  phraseId: id,
  startBar: z.number().int().min(1),
  endBar: z.number().int().min(1),
  category: z.enum([
    "theme",
    "transition",
    "ensemble",
    "phrasing",
    "playability",
    "intent",
  ]),
  severity: z.enum(["revise", "note"]),
  evidence: text,
  suggestion: text,
});
export type ReviewIssue = z.infer<typeof ReviewIssueSchema>;
export const ReviewSchema = z.object({
  summary: text,
  issues: z.array(ReviewIssueSchema).max(32),
});
export type Review = z.infer<typeof ReviewSchema>;
export const AuthoredCompositionSchema = z.object({
  request: CompositionRequestSchema,
  plan: CompositionPlanSchema,
  tracks: z.array(TrackDraftSchema).min(1).max(1024),
  candidates: z.array(ThemeCandidateSchema).max(2).default([]),
  reviews: z.array(ReviewSchema).default([]),
});
export type AuthoredComposition = z.infer<typeof AuthoredCompositionSchema>;
export interface GenerationResult {
  quality: "ready" | "needs_review";
  artifactDirectory: string;
  files: string[];
  durationSeconds: number;
  warnings: string[];
}

export const stages = [
  "plan",
  "themes",
  "select",
  "compose",
  "review",
  "repair",
] as const;
export type GenerationStage = (typeof stages)[number];

export function validateBlueprint(
  plan: Blueprint,
  request?: CompositionRequest,
) {
  compositionKey(plan.key);
  const unique = (values: string[], name: string) => {
    if (new Set(values).size !== values.length)
      throw new Error(`${name} ID 重复`);
  };
  unique(
    plan.tracks.map((t) => t.id),
    "声部",
  );
  unique(
    plan.phrases.map((p) => p.id),
    "乐句",
  );
  const trackIds = new Set(plan.tracks.map((t) => t.id));
  if (
    plan.tracks.filter((t) => t.instrumentId === 1024).length > 1 ||
    plan.tracks.filter((t) => t.instrumentId !== 1024).length > 15
  )
    throw new Error("最多 15 个旋律声部和 1 个鼓声部");
  for (const track of plan.tracks) {
    if (request?.instruments.includes(track.name)) {
      const profile = getSelectedInstrumentProfile(track.name);
      if (profile && !profile.gmProgramRanges.some(([first, last]) => track.instrumentId >= first && track.instrumentId <= last))
        throw new Error(`${track.name}: instrumentId ${track.instrumentId} 与所选乐器不符，需使用 GM program ${profile.gmProgramRanges.map(([first, last]) => first === last ? first : `${first}–${last}`).join(", ")}（从 0 开始；鼓为 1024）`);
    }
    if (track.range[0] > track.range[1])
      throw new Error(`${track.id}: 音域次序无效`);
    if (track.instrumentId === 1024 && track.tuning)
      throw new Error("鼓声部不能设置调弦");
    if (track.dependsOn.some((dep) => !trackIds.has(dep) || dep === track.id))
      throw new Error(`${track.id}: 声部依赖无效`);
  }
  orderedTracks(plan);
  for (const phrase of plan.phrases) {
    unique(
      phrase.roles.map((r) => r.trackId),
      "乐句职责",
    );
    if (
      phrase.roles.length !== trackIds.size ||
      phrase.roles.some((r) => !trackIds.has(r.trackId))
    )
      throw new Error(`${phrase.id}: 必须给每个声部安排演奏或留白职责`);
  }
  if (
    request?.instruments.length &&
    JSON.stringify([...request.instruments].sort()) !==
      JSON.stringify(plan.tracks.map((t) => t.name).sort())
  )
    throw new Error("声部名称及数量必须保留用户指定的乐器列表");
  const duration = plannedDuration(plan);
  if (
    request &&
    Math.abs(duration - request.durationSeconds) >
      Math.max(2, request.durationSeconds * 0.05)
  )
    throw new Error(
      `计划时长 ${duration.toFixed(2)} 秒与目标 ${request.durationSeconds} 秒相差超过 5%（至少 2 秒容差）`,
    );
  return plan;
}

export function orderedTracks(plan: Pick<Blueprint, "tracks">): TrackSpec[] {
  const ordered: TrackSpec[] = [];
  const pending = [...plan.tracks];
  while (pending.length) {
    const index = pending.findIndex((t) =>
      t.dependsOn.every((dep) => ordered.some((done) => done.id === dep)),
    );
    if (index < 0) throw new Error("声部依赖存在环或缺少目标");
    ordered.push(pending.splice(index, 1)[0]);
  }
  return ordered;
}

export function plannedDuration(plan: Blueprint) {
  return plan.phrases
    .flatMap((p) => p.bars)
    .reduce(
      (sum, b) => sum + (((b.signature[0] * 4) / b.signature[1]) * 60) / b.bpm,
      0,
    );
}

export function phraseStart(plan: Blueprint, phraseId: string) {
  const index = plan.phrases.findIndex((p) => p.id === phraseId);
  if (index < 0) throw new Error(`未知乐句 ${phraseId}`);
  return (
    1 + plan.phrases.slice(0, index).reduce((n, p) => n + p.bars.length, 0)
  );
}

export function validateSelection(
  plan: Blueprint,
  development: CompositionPlan["development"],
) {
  if (
    development.length !== plan.phrases.length ||
    new Set(development.map((d) => d.phraseId)).size !== development.length ||
    development.some((d) => !plan.phrases.some((p) => p.id === d.phraseId))
  )
    throw new Error("主题发展必须恰好覆盖每个乐句");
}

export function validateIssues(
  plan: Blueprint,
  review: Review,
  phraseId?: string,
) {
  for (const issue of review.issues) {
    const phrase = plan.phrases.find((p) => p.id === issue.phraseId);
    if (
      !phrase ||
      !plan.tracks.some((t) => t.id === issue.trackId) ||
      (phraseId && issue.phraseId !== phraseId)
    )
      throw new Error("复审引用了当前范围外的声部或乐句");
    const start = phraseStart(plan, phrase.id);
    if (
      issue.startBar < start ||
      issue.endBar < issue.startBar ||
      issue.endBar >= start + phrase.bars.length
    )
      throw new Error("复审小节范围超出目标乐句");
  }
}
