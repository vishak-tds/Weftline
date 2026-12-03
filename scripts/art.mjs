// Turns the flat-background renders into transparent WebP by un-mixing the background colour.
// Usage: node scripts/art.mjs <sourceDir> <outDir>
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const [src, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(src).filter((f) => f.endsWith(".png"))) {
  const { data, info } = await sharp(path.join(src, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  // Background differs slightly from corner to corner, so interpolate the four corner averages.
  const avg = (x0, y0) => {
    const s = [0, 0, 0]; let n = 0;
    for (let y = y0; y < y0 + 24; y++) for (let x = x0; x < x0 + 24; x++) { const i = (y * w + x) * 3; for (let c = 0; c < 3; c++) s[c] += data[i + c]; n++; }
    return s.map((v) => v / n);
  };
  const tl = avg(4, 4), tr = avg(w - 28, 4), bl = avg(4, h - 28), br = avg(w - 28, h - 28);
  const o = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, i = (y * w + x) * 3, j = (y * w + x) * 4;
    const d = [], bg = [];
    let a = 0;
    for (let c = 0; c < 3; c++) {
      bg[c] = (tl[c] * (1 - u) + tr[c] * u) * (1 - v) + (bl[c] * (1 - u) + br[c] * u) * v;
      let x2 = data[i + c] - bg[c];
      x2 = Math.sign(x2) * Math.max(0, Math.abs(x2) - 4);
      d[c] = x2;
      a = Math.max(a, x2 > 0 ? x2 / (255 - bg[c]) : -x2 / bg[c]);
    }
    a = Math.min(1, a);
    for (let c = 0; c < 3; c++) o[j + c] = a > 0 ? Math.max(0, Math.min(255, Math.round(bg[c] + d[c] / a))) : 255;
    o[j + 3] = Math.round(a * 255);
  }
  const target = path.join(out, f.replace(".png", ".webp"));
  await sharp(o, { raw: { width: w, height: h, channels: 4 } }).trim({ threshold: 6 }).resize({ width: 1100, withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 90 }).toFile(target);
  console.log(f, fs.statSync(target).size);
}
