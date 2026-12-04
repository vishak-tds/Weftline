import { describe, expect, it } from "vitest";
import type { Weave } from "../schema";
import { PRESETS, colourRuns, drawdown, expandColours, faceColour, firmness, floats, fullRepeat, preset, treadling, warpFace, weaveFaults } from "./weave";

const make = (id: string): Weave => ({ ...preset(id), warp: ["#111111"], weft: ["#eeeeee"] });

describe("weaves", () => {
  it("draws plain weave as a checkerboard", () => {
    expect(drawdown(make("plain"))).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(floats(make("plain"))).toEqual({ warp: 1, weft: 1 });
    expect(firmness(make("plain"))).toBe(1);
    expect(warpFace(make("plain"))).toBe(0.5);
  });
  it("gives a 3/1 twill floats of three and a warp face of three quarters", () => {
    const w = make("twill31");
    expect(floats(w)).toEqual({ warp: 3, weft: 3 });
    expect(warpFace(w)).toBe(0.75);
    // A true twill moves one end each pick.
    const d = drawdown(w);
    for (let p = 0; p < 4; p++) for (let e = 0; e < 4; e++) expect(d[(p + 1) % 4]![(e + 1) % 4]).toBe(d[p]![e]);
  });
  it.each([["satin5", 5], ["satin8", 8]] as const)("%s has one weft raiser per end and per pick, never touching", (id, n) => {
    const d = drawdown(make(id));
    for (const row of d) expect(row.filter((x) => !x)).toHaveLength(1);
    for (let e = 0; e < n; e++) expect(d.filter((row) => !row[e])).toHaveLength(1);
    const at = d.map((row) => row.indexOf(false));
    for (let p = 0; p < n; p++) expect(Math.abs(at[p]! - at[(p + 1) % n]!)).not.toBe(1);
    expect(floats(make(id))).toEqual({ warp: n - 1, weft: n - 1 });
  });
  it("every ready-made weave holds together", () => {
    for (const p of PRESETS) {
      expect(weaveFaults(make(p.id)), p.name).toEqual([]);
      expect(floats(make(p.id)).warp, p.name).toBeLessThan(Infinity);
    }
  });
  it("finds loose threads and bad drafts", () => {
    expect(weaveFaults({ ...make("plain"), peg: ["11", "01"] }).join(" ")).toContain("Pick 1 lifts every shaft");
    expect(weaveFaults({ ...make("plain"), peg: ["10", "10"] }).join(" ")).toContain("End 1, 2 never interlaces");
    expect(weaveFaults({ ...make("plain"), threading: [0, 5] }).join(" ")).toContain("does not exist");
    expect(weaveFaults({ ...make("plain"), threading: [0, 0] }).join(" ")).toContain("No end is drawn on shaft 2");
    expect(weaveFaults({ ...make("plain"), peg: ["1", "0"] }).join(" ")).toContain("does not match");
  });
  it("reduces the peg plan to treadles and rebuilds it", () => {
    const w = make("diamond");
    const t = treadling(w);
    expect(t.order.map((i) => t.tieUp[i])).toEqual(w.peg);
    expect(new Set(t.tieUp).size).toBe(t.tieUp.length);
  });
  it("colours the face and finds the full repeat", () => {
    const w: Weave = { ...make("plain"), warp: expandColours([["#000000", 2], ["#ffffff", 1]]), weft: ["#ff0000"] };
    expect(faceColour(w, 0, 0)).toBe("#000000");
    expect(faceColour(w, 0, 1)).toBe("#ff0000");
    expect(faceColour(w, 0, 2)).toBe("#ffffff");
    expect(fullRepeat(w)).toEqual({ ends: 6, picks: 2 });
    expect(colourRuns(w.warp)).toEqual([["#000000", 2], ["#ffffff", 1]]);
  });
});
