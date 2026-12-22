import {
  phraseStart,
  type CompositionPlan,
  type CompositionRequest,
  type Review,
  type TrackDraft,
} from "./schema.ts";
import { analyzeEnsemble, assembleComposition } from "./notation.ts";
import { getMusicStyle } from "./presets.ts";

export interface ReviewEntry extends Review {
  round: number;
  phraseId: string;
}

interface ScoreContext {
  request: CompositionRequest;
  plan: CompositionPlan | undefined;
  drafts: TrackDraft[];
}

export function compositionContext(
  state: ScoreContext,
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
  state: ScoreContext & { reviewIndex: number; round: number; reviews: ReviewEntry[] },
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
