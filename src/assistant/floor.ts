/** Questions about the spinning, weaving and knitting floors. */
import { DEPT_INFO, type Dept } from "@/config/modules";
import { addDays, fmtDay, fmtDayShort, fmtMoment, fmtTime } from "@/engine/dates";
import { fmtPct, fmtQu } from "@/engine/num";
import { can, type R } from "@/domain/core";
import { lastKnitDay, machineRows, programmeRows, yarnNeeds } from "@/domain/knitting/queries";
import { gradeSplit, inspectionsIn, openBreakdowns, openChecks, openStops, rollsWaiting } from "@/domain/production/queries";
import { minutesBetween } from "@/domain/production/shift";
import { frameRows, lastFrameDay, realisation } from "@/domain/spinning/queries";
import { lastPickDay, loomRows, runningOut } from "@/domain/weaving/queries";
import type { Unit } from "@/domain/schema";
import type { Ask, Intent } from "./types";

const FLOORS: Dept[] = ["spinning", "weaving", "knitting"];
const n = (x: number, one: string, many = `${one}s`): string => `${x} ${x === 1 ? one : many}`;
const span = (min: number): string => (min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`);
const code = (r: R, id: string): string => r.get("machines", id)?.code ?? "";
const unitsOf = (r: R, tenantId: string, dept: Dept): Unit[] => r.all("units").filter((u) => u.tenantId === tenantId && u.dept === dept && u.active);
const seesFloor = ({ r, user }: Ask) => can(r, user.id, "floor", "view") || FLOORS.some((d) => can(r, user.id, d, "view"));
const sees = (module: Dept | "floor") => ({ r, user }: Ask) => can(r, user.id, module, "view");

export const FLOOR: Intent[] = [
  {
    id: "breakdowns",
    example: "Which machines have broken down?",
    words: /broke(n)? ?down|breakdown|repair|fitter|\bmttr\b/i,
    allowed: seesFloor,
    answer: ({ r, user, now }) => {
      const open = openBreakdowns(r).filter((b) => b.tenantId === user.tenantId);
      if (!open.length) return { text: "No machine is broken down now.", href: "/make/breakdowns", hrefLabel: "Open breakdowns" };
      const waiting = open.filter((b) => b.status === "open").length;
      return {
        text: `${n(open.length, "machine is", "machines are")} broken down. ${waiting ? `${n(waiting, "has", "have")} not been taken up by maintenance yet.` : "Maintenance is on all of them."}`,
        head: ["Machine", "What happened", "Down for", "Now"],
        rows: open.map((b) => [code(r, b.machineId), `${b.urgent ? "Urgent: " : ""}${b.what}`, span(minutesBetween(b.openedAt, now)), b.status === "open" ? "Not taken up" : "Being repaired"]),
        href: "/make/breakdowns",
        hrefLabel: "Open breakdowns",
      };
    },
  },
  {
    id: "standing",
    example: "Which machines are standing now?",
    words: /standing|stopped now|not running|\bidle\b/i,
    allowed: seesFloor,
    answer: ({ r, user, dept, now }) => {
      const rows = (dept && FLOORS.includes(dept) ? [dept] : FLOORS)
        .flatMap((d) => openStops(r, d))
        .filter((s) => s.tenantId === user.tenantId)
        .map((s) => ({ s, mins: minutesBetween(s.from, now) }))
        .sort((x, z) => z.mins - x.mins);
      if (!rows.length) return { text: "Every machine is running.", href: "/make/stops", hrefLabel: "Open stoppages" };
      return {
        text: `${n(rows.length, "machine is", "machines are")} standing. ${code(r, rows[0]!.s.machineId)} has stood longest, ${span(rows[0]!.mins)}.`,
        head: ["Machine", "Floor", "Why", "Since"],
        rows: rows.slice(0, 12).map(({ s }) => [code(r, s.machineId), DEPT_INFO[s.dept].name, r.get("stopReasons", s.reasonId)?.name ?? "", fmtMoment(s.from)]),
        href: "/make/stops",
        hrefLabel: "Open stoppages",
      };
    },
  },
  {
    id: "beams",
    example: "Which looms need a new beam soon?",
    words: /\bbeams?\b|warp (will )?(run|finish)|gait/i,
    allowed: sees("weaving"),
    answer: ({ r, user, today }) => {
      const rows = unitsOf(r, user.tenantId, "weaving").flatMap((u) => runningOut(loomRows(r, u.id, today), 2));
      if (!rows.length) return { text: "No beam runs out in the next two days without one planned to follow.", href: "/weaving/looms", hrefLabel: "Open the loom plan" };
      return {
        text: `${n(rows.length, "loom")} will finish ${rows.length === 1 ? "its" : "their"} beam within two days with no beam planned next.`,
        head: ["Loom", "Cloth", "Left on beam", "Days left"],
        rows: rows.map((x) => [x.loom.code, x.sort?.name ?? "", fmtQu(x.left, "m"), x.days!.toFixed(1)]),
        href: "/weaving/looms",
        hrefLabel: "Open the loom plan",
      };
    },
  },
  {
    id: "rolls-waiting",
    example: "How many rolls are waiting for inspection?",
    words: /inspect|rolls? waiting|waiting.*rolls?/i,
    allowed: seesFloor,
    answer: ({ r, user, today }) => {
      const rows = (["weaving", "knitting"] as const).flatMap((d) =>
        unitsOf(r, user.tenantId, d).map((u) => {
          const w = rollsWaiting(r, u.id);
          const open = w.filter((x) => !x.held);
          return { d, u, open: open.length, held: w.length - open.length, qty: open.reduce((s, x) => s + x.pkg.qty, 0), oldest: open[0]?.madeOn ?? "" };
        }),
      );
      const total = rows.reduce((s, x) => s + x.open, 0);
      return {
        text: total ? `${n(total, "roll is", "rolls are")} waiting to be inspected.` : "No roll is waiting for inspection.",
        head: ["Unit", "Waiting", "Quantity", "Oldest made", "On hold"],
        rows: rows.map((x) => [x.u.name, String(x.open), fmtQu(x.qty, DEPT_INFO[x.d].uom === "m" ? "m" : "kg"), x.oldest ? `${fmtDayShort(x.oldest)}${x.oldest < addDays(today, -2) ? ", old" : ""}` : "–", String(x.held)]),
        href: "/weaving/inspection",
        hrefLabel: "Open grey inspection",
      };
    },
  },
  {
    id: "grades",
    example: "How much cloth was first quality this week?",
    words: /first quality|\bgrades?\b|four.?point|points per|a grade/i,
    allowed: seesFloor,
    answer: ({ r, today }) => {
      const from = addDays(today, -7);
      const to = addDays(today, -1);
      const rows = (["weaving", "knitting"] as const).map((d) => {
        const g = gradeSplit(inspectionsIn(r, d, from, to));
        const get = (k: string) => g.find((x) => x.grade === k);
        return [DEPT_INFO[d].name, String(g.reduce((s, x) => s + x.rolls, 0)), fmtPct(get("A")?.shareBp ?? 0), fmtPct(get("B")?.shareBp ?? 0), fmtPct(get("C")?.shareBp ?? 0)];
      });
      return { text: `Grades from ${fmtDay(from)} to ${fmtDay(to)}, by the four-point system. Shares are of the quantity inspected.`, head: ["Floor", "Rolls", "First (A)", "B", "Seconds (C)"], rows, href: "/weaving/inspection", hrefLabel: "Open grey inspection" };
    },
  },
  {
    id: "slow-machines",
    example: "Which looms ran slowest yesterday?",
    words: /(slow|worst|lowest|poor|least).*(looms?|frames?|knitting machines?)|(looms?|frames?|knitting machines?).*(slow|worst|lowest|poor|least)/i,
    allowed: seesFloor,
    answer: ({ r, user, today, text, dept: asked }) => {
      const dept: Dept = asked && FLOORS.includes(asked) ? asked : /frame/i.test(text) ? "spinning" : "weaving";
      const unit = unitsOf(r, user.tenantId, dept)[0];
      if (!unit) return { text: `There is no ${DEPT_INFO[dept].name.toLowerCase()} unit.` };
      let day = today;
      let rows: { code: string; what: string; effBp: number }[] = [];
      if (dept === "weaving") {
        day = lastPickDay(r, unit.id, today);
        const per = new Map<string, number[]>();
        for (const s of r.by("loomShifts", "date", day).filter((x) => x.unitId === unit.id)) for (const l of s.lines) if (l.picks > 0) per.set(l.loomId, [...(per.get(l.loomId) ?? []), l.effBp]);
        rows = [...per].map(([id, e]) => ({ code: code(r, id), what: r.get("items", r.get("loomRuns", r.by("loomRuns", "loom", id).find((x) => x.status === "running")?.id ?? "")?.itemId ?? "")?.name ?? "", effBp: Math.round(e.reduce((s, x) => s + x, 0) / e.length) }));
      } else if (dept === "spinning") {
        day = lastFrameDay(r, unit.id, today);
        rows = frameRows(r, unit.id, day).filter((f) => f.shifts > 0).map((f) => ({ code: f.machine.code, what: f.lot ? `Lot ${f.lot.code}` : "", effBp: f.effBp }));
      } else {
        day = lastKnitDay(r, today);
        rows = machineRows(r, unit.id, day).filter((m) => m.kg > 0 && m.could > 0).map((m) => ({ code: m.machine.code, what: m.item?.name ?? "", effBp: m.effBp }));
      }
      rows.sort((x, z) => x.effBp - z.effBp);
      if (!rows.length) return { text: `No ${DEPT_INFO[dept].machines} figures are entered yet.` };
      return {
        text: `Slowest ${DEPT_INFO[dept].machines} on ${fmtDay(day)}: ${rows[0]!.code} at ${fmtPct(rows[0]!.effBp)} efficiency.`,
        head: [DEPT_INFO[dept].machine.charAt(0).toUpperCase() + DEPT_INFO[dept].machine.slice(1), "Running", "Efficiency"],
        rows: rows.slice(0, 8).map((x) => [x.code, x.what || "–", fmtPct(x.effBp)]),
        href: dept === "weaving" ? "/weaving/picks" : dept === "spinning" ? "/spinning/frames" : "/knitting/machines",
        hrefLabel: `Open ${DEPT_INFO[dept].machines}`,
      };
    },
  },
  {
    id: "programmes",
    example: "Which knit programmes are behind?",
    words: /programmes?|\bprograms?\b/i,
    allowed: sees("knitting"),
    answer: ({ r, user, today }) => {
      const rows = programmeRows(r, user.tenantId, today).filter((p) => p.run.status === "running" || p.run.status === "planned");
      const late = rows.filter((p) => p.late);
      return {
        text: `${n(rows.filter((p) => p.run.status === "running").length, "programme is", "programmes are")} running. ${late.length ? `${n(late.length, "will", "will")} finish after the due date.` : "All will finish by their due dates."}`,
        head: ["Programme", "Fabric", "Done", "Due", "Ends"],
        rows: rows.map((p) => [p.run.number, p.item?.name ?? "", fmtPct(p.doneBp, 0), fmtDayShort(p.run.dueOn), p.finishOn ? `${fmtDayShort(p.finishOn)}${p.late ? ", late" : ""}` : "–"]),
        href: "/knitting/programmes",
        hrefLabel: "Open programmes",
      };
    },
  },
  {
    id: "knit-yarn",
    example: "Is there enough yarn for knitting?",
    words: /yarn.*knit|knit.*yarn/i,
    allowed: sees("knitting"),
    answer: ({ r, user, today }) => {
      const unit = unitsOf(r, user.tenantId, "knitting")[0];
      if (!unit) return { text: "There is no knitting unit." };
      const needs = yarnNeeds(r, unit.id, programmeRows(r, user.tenantId, today).filter((p) => p.run.unitId === unit.id));
      const short = needs.filter((y) => y.short > 0);
      return {
        text: short.length ? `${n(short.length, "yarn is", "yarns are")} short for the programmes on hand: ${short.map((y) => `${y.item.name}, ${fmtQu(y.short, "kg")}`).join("; ")}.` : "The floor and the yarn store hold enough for every programme.",
        head: ["Yarn", "Still to knit", "Planned", "On the floor", "In store", "Short"],
        rows: needs.map((y) => [y.item.name, fmtQu(y.need, "kg"), y.planned ? fmtQu(y.planned, "kg") : "–", fmtQu(y.floor, "kg"), fmtQu(y.store, "kg"), y.short ? fmtQu(y.short, "kg") : "–"]),
        href: "/knitting/yarn",
        hrefLabel: "Open yarn for knitting",
      };
    },
  },
  {
    id: "clocked-in",
    example: "Who has clocked in today?",
    words: /clock(ed)?.?(in|out)|attendance|who is on the floor|\bpunch/i,
    allowed: sees("floor"),
    answer: ({ r, user, today }) => {
      const mine = r.by("punches", "date", today).filter((p) => p.tenantId === user.tenantId).sort((a, b) => (a.at < b.at ? -1 : 1));
      const people = [...new Set(mine.map((p) => p.userId))].map((id) => {
        const ps = mine.filter((p) => p.userId === id);
        return { name: r.get("users", id)?.name ?? "", unit: r.get("units", ps[0]!.unitId)?.name ?? "", in: ps.find((p) => p.kind === "in")?.at ?? "", out: ps.at(-1)?.kind === "out" ? ps.at(-1)!.at : "", outside: ps.some((p) => p.distance >= 0 && !p.inside) };
      });
      if (!people.length) return { text: "Nobody has clocked in on the floor today.", href: "/make/clock", hrefLabel: "Open clock-ins" };
      return {
        text: `${n(people.length, "person has", "people have")} clocked in today; ${people.filter((p) => !p.out).length} are still in.`,
        head: ["Person", "Unit", "In", "Out", "Gate"],
        rows: people.map((p) => [p.name, p.unit, p.in ? fmtTime(p.in) : "–", p.out ? fmtTime(p.out) : "Still in", p.outside ? "Outside, with a reason" : "Inside"]),
        href: "/make/clock",
        hrefLabel: "Open clock-ins",
      };
    },
  },
  {
    id: "quality-notes",
    example: "What quality notes has the floor sent?",
    words: /quality notes?|floor (sent|saw|reported)|photos?\b/i,
    allowed: sees("floor"),
    answer: ({ r, user }) => {
      const open = openChecks(r).filter((c) => c.tenantId === user.tenantId);
      return {
        text: open.length ? `${n(open.length, "quality note is", "quality notes are")} open.` : "No quality note is open.",
        head: ["Note", "What was seen", "Machine", "Sent"],
        rows: open.map((c) => [c.number, c.what, code(r, c.machineId) || "–", fmtMoment(c.at)]),
        href: "/make/checks",
        hrefLabel: "Open quality notes",
      };
    },
  },
  {
    id: "realisation",
    example: "What is our yarn realisation?",
    words: /reali[sz]ation|\byield\b/i,
    allowed: sees("spinning"),
    answer: ({ r, today }) => {
      const to = addDays(today, -1);
      const weeks = [0, 1, 2, 3].map((k) => {
        const end = addDays(to, -7 * k);
        const from = addDays(end, -6);
        return { from, end, y: realisation(r, from, end) };
      });
      const all = realisation(r, addDays(to, -27), to);
      return {
        text: `Yarn realisation over the last four weeks is ${fmtPct(all.realisationBp)}: ${fmtQu(all.packed, "kg")} of yarn packed for ${fmtQu(all.waste, "kg")} of waste taken off.`,
        head: ["Week", "Yarn packed", "Waste", "Realisation"],
        rows: weeks.map((w) => [`${fmtDayShort(w.from)} to ${fmtDayShort(w.end)}`, fmtQu(w.y.packed, "kg"), fmtQu(w.y.waste, "kg"), fmtPct(w.y.realisationBp)]),
        href: "/spinning/waste",
        hrefLabel: "Open waste and realisation",
      };
    },
  },
];
