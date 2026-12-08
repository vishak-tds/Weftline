import { addDays, shiftMoment, type Day, type Moment } from "@/engine/dates";

/** Three shifts from 06:00. The night shift belongs to the day it began. */
export const SHIFT_START: Record<string, string> = { A: "06:00", B: "14:00", C: "22:00", G: "09:00" };
export function shiftAt(now: Moment, shifts: string[]): { date: Day; shift: string } {
  const date = now.slice(0, 10);
  const t = now.slice(11, 16);
  if (!shifts.includes("B")) return { date, shift: shifts[0] ?? "G" };
  if (t < "06:00") return { date: addDays(date, -1), shift: shifts.includes("C") ? "C" : "B" };
  return { date, shift: t < "14:00" ? "A" : t < "22:00" || !shifts.includes("C") ? "B" : "C" };
}
/** How early a person may clock in and still be counted on the shift about to start. */
export const EARLY_MIN = 60;
/** Longest a clock-in stays open; after this it counts as a forgotten clock-out. */
export const OPEN_MAX_MIN = 16 * 60;
/** The shift someone clocking in works: a shift starting within the hour wins, so an early arrival is not put on the shift that is ending. */
export function clockInShift(at: Moment, shifts: string[]): { date: Day; shift: string } {
  const now = shiftAt(at, shifts);
  const soon = shiftAt(shiftMoment(at, EARLY_MIN), shifts);
  return soon.shift !== now.shift || soon.date !== now.date ? soon : now;
}
/** Whole minutes between two moments. */
export const minutesBetween = (a: Moment, b: Moment): number => Math.round((Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 60_000);
