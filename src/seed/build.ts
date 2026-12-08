/** Writes the demo world to public/seed. Run with `npm run seed`. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pack } from "@/engine/pack";
import { buildWorld } from "./world";

const started = Date.now();
const data = buildWorld().dump();
const json = JSON.stringify(pack(data));
const version = createHash("sha256").update(json).digest("hex").slice(0, 12);
const dir = path.join(process.cwd(), "public", "seed");
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, `${version}.json`), json);
fs.writeFileSync(path.join(process.cwd(), "src", "seed", "version.ts"), `/** Written by \`npm run seed\`. */\nexport const SEED_VERSION = "${version}";\n`);
const rows = Object.values(data).reduce((a, r) => a + r.length, 0);
console.log(`seed ${version}: ${rows} rows, ${(json.length / 1024 / 1024).toFixed(2)} MB, ${Date.now() - started} ms`);
