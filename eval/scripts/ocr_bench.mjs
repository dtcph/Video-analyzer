/**
 * OCR bench (V6): runs src/ocr.ts of the dev server in Chrome (WebGPU) over eval/.out/ocr-corpus/ and scores every
 * picture (share of ground-truth characters found). Needs puppeteer-core (not in package.json, like the other
 * Chrome-driven scripts, see TODO.md): NODE_PATH-style resolution via PUPPETEER_FROM.
 *   python3 eval/scripts/ocr_corpus.py && npx vite --port 5174 &
 *   PUPPETEER_FROM=/path/with/node_modules/ node eval/scripts/ocr_bench.mjs [dir] [name-filter]   (SHOW=1 prints the lines)
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(process.env.PUPPETEER_FROM || import.meta.url);
const puppeteer = require("puppeteer-core");
const DIR = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".out", "ocr-corpus") + "/";
const only = process.argv[3];
const cases = JSON.parse(fs.readFileSync(DIR + "cases.json", "utf8")).filter((c) => !only || c.name.includes(only));
const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new",
  args: ["--enable-unsafe-webgpu", "--enable-features=WebAssemblyJSPI,Vulkan", "--use-angle=metal", "--no-first-run"] });
const p = await b.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://localhost:5174/", { waitUntil: "load" });
await p.evaluate(async () => { const m = await import("/src/ocr.ts"); window.__ocr = m; await m.loadOcr(); });
const lcs = (a, b) => { const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0)); for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]); return d[a.length][b.length]; };
const norm = (s) => s.replace(/\s/g, "").normalize("NFC");
let totalScore = 0, n = 0;
for (const c of cases) {
  const data = "data:image/jpeg;base64," + fs.readFileSync(DIR + c.name + ".jpg").toString("base64");
  const r = await p.evaluate(async (data) => {
    const img = new Image(); img.src = data; await img.decode();
    const t0 = performance.now(); const lines = await window.__ocr.recognise(img, () => false);
    return { ms: Math.round(performance.now() - t0), lines: lines.map((l) => l.text), stats: JSON.parse(JSON.stringify(window.__ocr.stats, (k, v) => v === Infinity ? -1 : v)), nat: [img.naturalWidth, img.naturalHeight] };
  }, data);
  // each GT line takes the best still unused output line
  const used = new Set(); let ok = 0, tot = 0;
  for (const g of c.gt.map(norm)) {
    let best = -1, bs = 0; r.lines.forEach((l, i) => { if (used.has(i)) return; const m = lcs(g, norm(l)); if (m > bs) { bs = m; best = i; } });
    if (best >= 0) used.add(best); ok += bs; tot += g.length;
  }
  const sc = ok / tot; totalScore += sc; n++;
  const st = r.stats;
  console.log(`${c.name.padEnd(22)} ${(sc * 100).toFixed(0).padStart(3)}%  ${String(r.ms).padStart(5)} ms  src ${r.nat.join("x")} shot ${st.shot.join("x")}  det passes ${st.passes.length} (${[...new Set(st.passes.map((q) => "x" + q.scale.toFixed(2)))].join(",")})  lines ${r.lines.length}/${c.gt.length} flipped ${st.crops.flipped}`);
  if (process.env.SHOW) console.log("     ", r.lines.join(" | "));
}
console.log("mean", (totalScore / n * 100).toFixed(1) + "%", "errors:", errs);
await b.close();
