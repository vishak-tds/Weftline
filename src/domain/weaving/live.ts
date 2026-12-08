import type { LoomRow } from "./queries";

/**
 * The loom shed as it would look with loom sensors. There are none in a demo, so running, stopping and
 * speed are worked out from each loom's last shift. Open stoppages and machine status are the real records.
 */
export type LoomState = "running" | "warp" | "weft" | "stopped" | "maintenance" | "idle";
export interface Reading {
  state: LoomState;
  rpm: number;
  picks: number;
  effBp: number;
  /** Seconds in this state. */
  since: number;
  metres: number;
}
export const STATE_NAME: Record<LoomState, string> = { running: "Running", warp: "Warp break", weft: "Weft break", stopped: "Stopped", maintenance: "Maintenance", idle: "No beam" };

function noise(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97) >>> 0;
  return ((x ^ (x >>> 15)) >>> 0) / 4_294_967_296;
}
function hashOf(s: string): number {
  let h = 2_166_136_261;
  for (let n = 0; n < s.length; n++) h = Math.imul(h ^ s.charCodeAt(n), 16_777_619) >>> 0;
  return h;
}
/** `t` is seconds since the shift began, plus the seconds the screen has been open. */
export function readLoom(x: LoomRow, t: number): Reading {
  const none = { rpm: 0, picks: 0, effBp: 0, since: 0, metres: 0 };
  if (x.loom.status === "maintenance") return { state: "maintenance", ...none };
  if (x.stop || x.loom.status === "stopped") return { state: "stopped", ...none };
  if (!x.run) return { state: "idle", ...none };
  const seed = hashOf(x.loom.id);
  const eff = Math.min(0.97, Math.max(0.5, (x.last?.effBp || 8800) / 10_000 + (noise(seed + 7) - 0.5) * 0.03));
  // Runs, then stands for a minute or two, so that over a shift the loom keeps its efficiency.
  const stand = 70 + noise(seed) * 90;
  const cycle = stand / (1 - eff);
  const at = t + noise(seed + 1) * cycle;
  const phase = at % cycle;
  const turn = Math.floor(at / cycle);
  const running = phase < cycle - stand;
  const warpShare = x.last && x.last.warp + x.last.weft > 0 ? x.last.warp / (x.last.warp + x.last.weft) : 0.4;
  const picks = Math.round((x.spec.rpm || 600) * (t / 60) * eff);
  const ppi = Number(x.sort?.attrs.ppi ?? 0);
  return {
    state: running ? "running" : noise(seed + turn * 31) < warpShare ? "warp" : "weft",
    rpm: running ? Math.round((x.spec.rpm || 600) * (0.985 + noise(seed + Math.floor(t / 3)) * 0.03)) : 0,
    picks,
    effBp: Math.round(eff * 10_000),
    since: Math.round(running ? phase : phase - (cycle - stand)),
    metres: ppi > 0 ? (picks / ppi) * 0.0254 : 0,
  };
}
