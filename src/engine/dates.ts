/** Calendar dates are "YYYY-MM-DD" strings; moments are "YYYY-MM-DDTHH:mm". No time zones anywhere. */
export type Day = string;
export type Moment = string;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const toUtc = (d: Day): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUtc = (t: number): Day => new Date(t).toISOString().slice(0, 10);

export const addDays = (d: Day, n: number): Day => fromUtc(toUtc(d) + n * 86_400_000);
export const diffDays = (a: Day, b: Day): number => Math.round((toUtc(a) - toUtc(b)) / 86_400_000);
export const weekday = (d: Day): number => new Date(toUtc(d)).getUTCDay();
export const monthOf = (d: Day): string => d.slice(0, 7);
export const dayOf = (m: Moment): Day => m.slice(0, 10);
export const monthStart = (d: Day): Day => `${d.slice(0, 7)}-01`;

export function rangeDays(from: Day, to: Day): Day[] {
  const out: Day[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Indian financial year of a date: 2026-11-30 -> "26-27". */
export function fyOf(d: Day): string {
  const y = +d.slice(0, 4);
  const start = +d.slice(5, 7) >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function fyStart(d: Day): Day {
  const y = +d.slice(0, 4);
  return `${+d.slice(5, 7) >= 4 ? y : y - 1}-04-01`;
}

export const fmtDay = (d: Day): string => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
export const fmtDayShort = (d: Day): string => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}`;
export const fmtMonth = (m: string): string => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
export const fmtWeekday = (d: Day): string => WEEKDAYS[weekday(d)]!;
export const fmtMoment = (m: Moment): string => `${fmtDayShort(m.slice(0, 10))}, ${m.slice(11, 16)}`;
/** "1 day", "4 days". */
export const fmtTime = (m: Moment): string => m.slice(11, 16);
/** A moment, so many minutes later. */
export const shiftMoment = (m: Moment, minutes: number): Moment => new Date(Date.parse(`${m}:00Z`) + minutes * 60_000).toISOString().slice(0, 16);
export const nDays = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;
export const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;
