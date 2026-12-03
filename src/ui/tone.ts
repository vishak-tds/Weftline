export type Tone = "good" | "warn" | "bad" | "info" | "plain";

/** good when at or above the goal, warn just under it, bad beyond that. */
export function toneAbove(value: number, goal: number, slack: number): "good" | "warn" | "bad" {
  return value >= goal ? "good" : value >= goal - slack ? "warn" : "bad";
}
export function toneBelow(value: number, ceiling: number, slack: number): "good" | "warn" | "bad" {
  return value <= ceiling - slack ? "good" : value <= ceiling ? "warn" : "bad";
}
export const TONE_WORD = { good: "On target", warn: "Close to the limit", bad: "Needs attention" } as const;
