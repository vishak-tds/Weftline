// Crops a transparent render to the pixels that are really there (alpha above 40), in place.
// Usage: node scripts/art-trim.mjs public/art/stock.webp
import sharp from "sharp";
import fs from "node:fs";

for (const file of process.argv.slice(2)) {
  const { data, info } = await sharp(fs.readFileSync(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const rows = new Array(info.height).fill(0);
  const cols = new Array(info.width).fill(0);
  for (let y = 4; y < info.height - 4; y++) for (let x = 4; x < info.width - 4; x++) if (data[(y * info.width + x) * 4 + 3] > 40) { rows[y]++; cols[x]++; }
  const first = (a) => a.findIndex((n) => n > 6);
  const last = (a) => a.length - 1 - [...a].reverse().findIndex((n) => n > 6);
  const left = first(cols), top = first(rows), width = last(cols) - left + 1, height = last(rows) - top + 1;
  await sharp(fs.readFileSync(file)).extract({ left, top, width, height }).webp({ quality: 88, alphaQuality: 90 }).toFile(`${file}.tmp`);
  fs.renameSync(`${file}.tmp`, file);
  console.log(file, width, height);
}
