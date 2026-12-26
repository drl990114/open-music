import type { PlayerOptions } from "@local-score/engine";

export type PracticeSettings = Pick<PlayerOptions, "speed" | "metronome" | "countIn">;

// The menu, keyboard and restored project settings use the same ordered steps.
export const practiceSpeeds: readonly number[] = [25, 50, 75, 80, 85, 90, 95, 100, 125, 150, 200];

export function practiceSpeedStep(key: string) {
  if (key === "[") return -1;
  if (key === "]") return 1;
  if (key === "0") return 0;
}

export function nextPracticeSpeed(current: number, step: -1 | 0 | 1) {
  if (step === 0) return 100;
  // The SDK also accepts values between menu steps.
  return step > 0
    ? practiceSpeeds.find(speed => speed > current)
    : practiceSpeeds.filter(speed => speed < current).at(-1);
}
