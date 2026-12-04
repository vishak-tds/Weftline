import bwipjs from "bwip-js/generic";

/** Bars as [x, width] in modules, with the total width. */
export interface Bars {
  bars: [number, number][];
  width: number;
}
interface RawLinear {
  sbs: number[];
}
interface RawMatrix {
  pixs: number[];
  pixx: number;
  pixy: number;
}
export function code128(text: string): Bars {
  const out = bwipjs.raw({ bcid: "code128", text }) as unknown as RawLinear[];
  const bars: [number, number][] = [];
  let x = 0;
  out[0]!.sbs.forEach((w, i) => {
    if (i % 2 === 0) bars.push([x, w]);
    x += w;
  });
  return { bars, width: x };
}
/** Rows of dark squares. */
export function qrCode(text: string): boolean[][] {
  const m = (bwipjs.raw({ bcid: "qrcode", text, eclevel: "M" } as never) as unknown as RawMatrix[])[0]!;
  return Array.from({ length: m.pixy }, (_, y) => Array.from({ length: m.pixx }, (_, x) => m.pixs[y * m.pixx + x] === 1));
}

/** A grey-scale picture of a code, used to prove a printed one can be read back. */
export function paint(kind: "code128" | "qr", text: string, scale = 3): { width: number; height: number; luma: Uint8ClampedArray } {
  const quiet = 10;
  const grid: boolean[][] = kind === "qr" ? qrCode(text) : (() => {
    const b = code128(text);
    const row = Array.from({ length: b.width }, () => false);
    for (const [x, w] of b.bars) row.fill(true, x, x + w);
    return Array.from({ length: 30 }, () => row);
  })();
  const width = (grid[0]!.length + quiet * 2) * scale;
  const height = (grid.length + quiet * 2) * scale;
  const luma = new Uint8ClampedArray(width * height).fill(255);
  grid.forEach((row, y) =>
    row.forEach((on, x) => {
      if (!on) return;
      for (let dy = 0; dy < scale; dy++) luma.fill(0, ((y + quiet) * scale + dy) * width + (x + quiet) * scale, ((y + quiet) * scale + dy) * width + (x + quiet + 1) * scale);
    }),
  );
  return { width, height, luma };
}
