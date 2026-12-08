import type { Dept } from "@/config/modules";
import type { Day } from "@/engine/dates";
import type { R } from "@/domain/core";
import type { User } from "@/domain/schema";

export interface Answer {
  text: string;
  head?: string[];
  rows?: string[][];
  href?: string;
  hrefLabel?: string;
  follow: string[];
  known: boolean;
}
export interface Ask {
  r: R;
  user: User;
  today: Day;
  /** The demo clock when the question was asked. */
  now: string;
  dept?: Dept;
  text: string;
}
export interface Intent {
  id: string;
  /** Shown as a suggestion, and used by the tests. */
  example: string;
  words: RegExp;
  allowed?: (a: Ask) => boolean;
  answer: (a: Ask) => Omit<Answer, "follow" | "known">;
}
