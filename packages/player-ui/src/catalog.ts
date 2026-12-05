import { WELCOME_SCORE_METADATA, WELCOME_SCORE_TITLES } from "@local-score/engine/welcome-score-info";

export const localSnapshots = [
  { id: "demo", ...WELCOME_SCORE_METADATA, titles: WELCOME_SCORE_TITLES },
] as const;
