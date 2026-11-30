import {
  Annotation,
  StateGraph,
  START,
  END,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import type { z } from "zod";
import {
  BlueprintSchema,
  ThemeCandidatesSchema,
  ThemeSelectionSchema,
  TrackDraftSchema,
  ReviewSchema,
  orderedTracks,
  phraseStart,
  validateBlueprint,
  validateSelection,
  validateIssues,
  type Blueprint,
  type CompositionPlan,
  type CompositionRequest,
  type ThemeCandidate,
  type TrackDraft,
  type ReviewIssue,
  type Review,
  type GenerationResult,
  type GenerationStage,
} from "./schema.ts";
import type { CompositionModel } from "./model.ts";
import {
  analyzeEnsemble,
  applyScopedRepair,
  assembleComposition,
  draftKey,
  validateFragment,
} from "./notation.ts";
import type { AuthoredComposition } from "./schema.ts";
import { getMusicStyle, getSelectedInstrumentProfile } from "./presets.ts";

interface RepairTarget {
  trackId: string;
  phraseId: string;
  issues: ReviewIssue[];
}
interface ReviewEntry extends Review {
  round: number;
  phraseId: string;
}
const replace = <T>(initial: () => T) => ({
  reducer: (_left: T, right: T) => right,
  default: initial,
});
export const CompositionState = Annotation.Root({
  request: Annotation<CompositionRequest>(),
  blueprint: Annotation<Blueprint | undefined>(),
  candidates: Annotation<ThemeCandidate[]>(replace<ThemeCandidate[]>(() => [])),
  plan: Annotation<CompositionPlan | undefined>(),
  drafts: Annotation<TrackDraft[]>(replace<TrackDraft[]>(() => [])),
  composeIndex: Annotation<number>(replace(() => 0)),
  reviewIndex: Annotation<number>(replace(() => 0)),
  round: Annotation<number>(replace(() => 0)),
  reviews: Annotation<ReviewEntry[]>(replace<ReviewEntry[]>(() => [])),
  issues: Annotation<ReviewIssue[]>(replace<ReviewIssue[]>(() => [])),
  repairs: Annotation<RepairTarget[]>(replace<RepairTarget[]>(() => [])),
  repairIndex: Annotation<number>(replace(() => 0)),
  result: Annotation<GenerationResult | undefined>(),
});
type State = typeof CompositionState.State;

export interface GenerationProgress {
  phase: GenerationStage | "validate" | "export";
  trackId?: string;
  phraseId?: string;
  completed?: number;
  total?: number;
  round?: number;
  issues?: ReviewIssue[];
}

function tasks(plan: CompositionPlan) {
  return orderedTracks(plan)
    .flatMap((track) =>
      plan.phrases.map((phrase) => ({
        trackId: track.id,
        phraseId: phrase.id,
      })),
    )
    .filter((t) => draftKey(t) !== draftKey(plan.theme.fragment));
}

export function compositionContext(
  state: Pick<State, "request" | "plan" | "drafts">,
  target: { trackId: string; phraseId: string },
) {
  const plan = state.plan!;
  const index = plan.phrases.findIndex((p) => p.id === target.phraseId);
  const neighbours = plan.phrases.slice(Math.max(0, index - 1), index + 2);
  return {
    request: state.request,
    styleProfile: getMusicStyle(state.request.styleId),
    plan,
    target: {
      track: plan.tracks.find((t) => t.id === target.trackId),
      phrase: plan.phrases[index],
      startBar: phraseStart(plan, target.phraseId),
    },
    neighbouringPhrases: neighbours,
    existingParts: state.drafts.filter((d) =>
      neighbours.some((p) => p.id === d.phraseId),
    ),
  };
}

export function reviewContext(
  state: Pick<
    State,
    "request" | "plan" | "drafts" | "reviewIndex" | "round" | "reviews"
  >,
) {
  const plan = state.plan!;
  const phrase = plan.phrases[state.reviewIndex];
  if (!phrase) throw new Error("复审乐句不存在");
  const { song } = assembleComposition(plan, state.drafts, state.request);
  const analysis = analyzeEnsemble(plan, song);
  const neighbours = plan.phrases.slice(
    Math.max(0, state.reviewIndex - 1),
    state.reviewIndex + 2,
  );
  const first = phraseStart(plan, neighbours[0].id) - 1;
  const lastPhrase = neighbours[neighbours.length - 1];
  const end = phraseStart(plan, lastPhrase.id) - 1 + lastPhrase.bars.length;
  return {
    request: state.request,
    styleProfile: getMusicStyle(state.request.styleId),
    plan,
    target: { ...phrase, startBar: phraseStart(plan, phrase.id) },
    previousReview: state.reviews.filter(
      (r) => r.round < state.round && r.phraseId === phrase.id,
    ),
    actualParts: song.parts.map((part, index) => ({
      trackId: plan.tracks[index].id,
      tuning: part.tuning,
      startBar: first + 1,
      measures: part.measures.slice(first, end),
      observations: analysis[index].bars.slice(first, end),
    })),
    formOverview: plan.phrases.map((p) => {
      const start = phraseStart(plan, p.id) - 1;
      return {
        phraseId: p.id,
        section: p.section,
        energy: p.energy,
        parts: analysis.map((t) => ({
          trackId: t.trackId,
          attacks: t.bars
            .slice(start, start + p.bars.length)
            .map((b) => b.attacks),
          restBeats: t.bars
            .slice(start, start + p.bars.length)
            .map((b) => b.restBeats),
        })),
      };
    }),
  };
}

export function createCompositionWorkflow(options: {
  model: CompositionModel;
  checkpointer?: BaseCheckpointSaver;
  publish: (
    composition: AuthoredComposition,
    quality: GenerationResult["quality"],
  ) => Promise<GenerationResult>;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => Promise<void>;
}) {
  async function progress(value: GenerationProgress) {
    options.signal?.throwIfAborted();
    await options.onProgress?.(value);
  }
  async function generate<T>(
    stage: GenerationStage,
    schema: z.ZodType<T>,
    context: unknown,
    validate?: (value: T) => void,
  ) {
    const value = schema.parse(
      await options.model.generate({
        stage,
        schema,
        context,
        validate,
        signal: options.signal,
      }),
    );
    // Injected adapters/test models are held to the same contracts as AI SDK.
    validate?.(value);
    options.signal?.throwIfAborted();
    return value;
  }
  return new StateGraph(CompositionState)
    .addNode("createPlan", async (state) => {
      await progress({ phase: "plan" });
      const blueprint = await generate(
        "plan",
        BlueprintSchema,
        { ...state.request, styleProfile: getMusicStyle(state.request.styleId), selectedInstrumentProfiles: state.request.instruments.flatMap(name => {
          const profile = getSelectedInstrumentProfile(name);
          return profile ? [profile] : [];
        }) },
        (value) => {
          validateBlueprint(value, state.request);
        },
      );
      return { blueprint };
    })
    .addNode("themes", async (state) => {
      await progress({ phase: "themes" });
      const { candidates } = await generate(
        "themes",
        ThemeCandidatesSchema,
        { request: state.request, styleProfile: getMusicStyle(state.request.styleId), plan: state.blueprint },
        (value) => {
          if (
            value.candidates[0].id === value.candidates[1].id ||
            draftKey(value.candidates[0].fragment) !==
              draftKey(value.candidates[1].fragment)
          )
            throw new Error("两个候选需不同 ID，并使用同一声部和乐句以便比较");
          for (const candidate of value.candidates)
            validateFragment(state.blueprint!, candidate.fragment, true);
        },
      );
      return { candidates };
    })
    .addNode("select", async (state) => {
      await progress({ phase: "select" });
      const selection = await generate(
        "select",
        ThemeSelectionSchema,
        { request: state.request, styleProfile: getMusicStyle(state.request.styleId), plan: state.blueprint, candidates: state.candidates },
        (value) => {
          if (!state.candidates.some((c) => c.id === value.candidateId))
            throw new Error("选定主题不存在");
          validateSelection(state.blueprint!, value.development);
        },
      );
      const theme = state.candidates.find(
        (c) => c.id === selection.candidateId,
      )!;
      const plan: CompositionPlan = {
        ...state.blueprint!,
        version: 1,
        theme,
        selectionReason: selection.reason,
        development: selection.development,
      };
      // The chosen musical idea is actual score content, not just a prompt.
      return { plan, drafts: [theme.fragment] };
    })
    .addNode("compose", async (state) => {
      const pending = tasks(state.plan!);
      const target = pending[state.composeIndex];
      if (!target) return {};
      await progress({
        phase: "compose",
        ...target,
        completed: state.composeIndex,
        total: pending.length,
      });
      const draft = await generate(
        "compose",
        TrackDraftSchema,
        compositionContext(state, target),
        (value) => {
          if (draftKey(value) !== draftKey(target))
            throw new Error("生成片段与当前目标不符");
          validateFragment(state.plan!, value);
        },
      );
      return {
        drafts: [...state.drafts, draft],
        composeIndex: state.composeIndex + 1,
      };
    })
    .addNode("validate", async (state) => {
      await progress({ phase: "validate", round: state.round });
      assembleComposition(state.plan!, state.drafts, state.request);
      return { reviewIndex: 0, issues: [] };
    })
    .addNode("review", async (state) => {
      const phrase = state.plan!.phrases[state.reviewIndex];
      await progress({
        phase: "review",
        phraseId: phrase.id,
        completed: state.reviewIndex,
        total: state.plan!.phrases.length,
        round: state.round,
      });
      const review = await generate(
        "review",
        ReviewSchema,
        reviewContext(state),
        (value) => validateIssues(state.plan!, value, phrase.id),
      );
      await progress({
        phase: "review",
        phraseId: phrase.id,
        completed: state.reviewIndex + 1,
        total: state.plan!.phrases.length,
        round: state.round,
        issues: [...state.issues, ...review.issues],
      });
      return {
        reviews: [
          ...state.reviews,
          { ...review, round: state.round, phraseId: phrase.id },
        ],
        issues: [...state.issues, ...review.issues],
        reviewIndex: state.reviewIndex + 1,
      };
    })
    .addNode("scheduleRepairs", (state) => {
      const grouped = new Map<string, RepairTarget>();
      for (const issue of state.issues.filter((i) => i.severity === "revise")) {
        const key = draftKey(issue);
        const target = grouped.get(key) ?? {
          trackId: issue.trackId,
          phraseId: issue.phraseId,
          issues: [],
        };
        target.issues.push(issue);
        grouped.set(key, target);
      }
      return {
        repairs: [...grouped.values()],
        repairIndex: 0,
        round: state.round + 1,
      };
    })
    .addNode("repair", async (state) => {
      const target = state.repairs[state.repairIndex];
      const original = state.drafts.find(
        (d) => draftKey(d) === draftKey(target),
      )!;
      const allowedBars = [
        ...new Set(
          target.issues.flatMap((i) =>
            Array.from(
              { length: i.endBar - i.startBar + 1 },
              (_, n) => i.startBar + n,
            ),
          ),
        ),
      ];
      await progress({
        phase: "repair",
        trackId: target.trackId,
        phraseId: target.phraseId,
        completed: state.repairIndex,
        total: state.repairs.length,
        round: state.round,
      });
      const draft = await generate(
        "repair",
        TrackDraftSchema,
        {
          ...compositionContext(state, target),
          original,
          issues: target.issues,
          allowedBars,
        },
        (value) => {
          applyScopedRepair(state.plan!, original, value, target.issues);
        },
      );
      return {
        drafts: state.drafts.map((d) =>
          draftKey(d) === draftKey(target) ? draft : d,
        ),
        repairIndex: state.repairIndex + 1,
      };
    })
    .addNode("publish", async (state) => {
      await progress({
        phase: "export",
        round: state.round,
        issues: state.issues,
      });
      const quality = state.issues.some((i) => i.severity === "revise")
        ? "needs_review"
        : "ready";
      const result = await options.publish(
        {
          request: state.request,
          plan: state.plan!,
          candidates: state.candidates,
          tracks: state.drafts,
          reviews: state.reviews,
        },
        quality,
      );
      return { result };
    })
    .addEdge(START, "createPlan")
    .addEdge("createPlan", "themes")
    .addEdge("themes", "select")
    .addEdge("select", "compose")
    .addConditionalEdges("compose", (state) =>
      state.composeIndex < tasks(state.plan!).length ? "compose" : "validate",
    )
    .addEdge("validate", "review")
    .addConditionalEdges("review", (state) =>
      state.reviewIndex < state.plan!.phrases.length
        ? "review"
        : state.round < 2 && state.issues.some((i) => i.severity === "revise")
          ? "scheduleRepairs"
          : "publish",
    )
    .addEdge("scheduleRepairs", "repair")
    .addConditionalEdges("repair", (state) =>
      state.repairIndex < state.repairs.length ? "repair" : "validate",
    )
    .addEdge("publish", END)
    .compile({ checkpointer: options.checkpointer });
}
