# CLAUDE.md

**Scene Lens (V5):** client-side website (desktop Chrome). Photo, video or webcam → object detection with boxes and counts, optional face and expression analysis, treemap popup, scene suggestion with comparison to typical values. UI in Korean (default) and English. No backend, no storage; nothing leaves the computer. Non-commercial study project.

**Resuming?** Read [TODO.md](TODO.md) (open license checks) and [eval/REPORT.md](eval/REPORT.md) (what was built and measured). Reasoning behind every constant: [eval/02-objektmodell.md](eval/02-objektmodell.md) (object model), [eval/03-emotionen.md](eval/03-emotionen.md) (emotion chain), [eval/04-runtime.md](eval/04-runtime.md) (runtime). Layout contract: [docs/grid.md](docs/grid.md).

## Rules

- Work in small steps; report what changed, what was checked and what is open. **Never `git commit` or `git push` without an explicit request.**
- Gate after every change set: `npx tsc --noEmit && npm run build`. There is no lint, test or format tooling in this repo.
- Don't change code, `package.json` or the lockfile as a side effect of a restructure. New libraries only with a one-sentence reason; verify APIs against the installed version.
- Every number in `src/detector.ts` is backed by a measurement in `eval/02-objektmodell.md`: don't change one without re-measuring.
- A new runtime dependency or model goes into `public/THIRD_PARTY_NOTICES.txt` with its license.
- `eval/fixtures/` (Wikimedia images with their own licenses) is local only: gitignored, never commit. `eval/.out`, `eval/pool*`, `dist`, `public/wasm` are ignored build/measurement output.
- The previous Object Counter (YOLOv8) is archived outside the repo (`../scene-lens-revision_alt-backup/`) and is not part of V5. Don't re-add YOLO (AGPL-3.0).
- Layout: only tokens from the block at the top of `src/style.css` (see `docs/grid.md`), no loose px values.

## Commands

```bash
npm install          # postinstall copies the MediaPipe WASM into public/wasm
npm run dev | build | preview
npm run typecheck    # tsc --noEmit
```

`vercel.json`: `npm ci`, `npm run build`, output `dist`, Content-Type and cache headers for `.onnx`, `.task`, `.wasm`. `eval.html` / `eval-models.html` are dev-only measurement pages (not in the build). The measurement scripts that drive Chrome with `puppeteer-core` are in the local backup (`eval/scripts/`), not in the repo.

## Architecture

Vanilla TypeScript 5.6 + Vite 6, no framework. One `index.html` with two screens (home, analysis) and two modals (treemap, comparison). `src/main.ts` wires everything.

```
detector.ts     D-FINE-M (Objects365 → COCO, 80 classes) via ONNX Runtime Web, WebGPU, WASM fallback
faces.ts        MediaPipe Face Landmarker → alignment → HSEmotion EfficientNet-B0 (8 classes, "Unclear" < 40 %)
ort.ts          shared ORT loader (JSPI build); exclusive() runs ORT work one piece at a time
tracker.ts      video tracking, class by score-weighted majority, count follows the majority
scenes.ts       scene reference values (hand-estimated, not measured)
ocr.ts + ocrCore.ts  text recognition on still frames (PP-OCRv5 det + Korean/English rec, ONNX via ort.ts; core = pure pre/post-processing)
treemap*.ts (treemap + recognised text = "analysed information" popup), compareModal.ts, icons.ts (Font Awesome as inline SVG)
i18n.ts, strings.ts, labels.ts, coco.ts      texts (ko/en) and class names
style.css       one grid: 12/8/4 columns, 8 px baseline, tokens only
```

- **Models** (`public/models/`): `dfine_m_obj2coco.wf16.onnx` (weights stored as fp16, computed in fp32), `enet_b0_8_va_mtl.wf16.onnx`, `face_landmarker.task`, `ppocrv5_mobile_det.onnx`, `ppocrv5_korean_mobile_rec.onnx` (+ `ppocrv5_korean_dict.txt`). Loaded lazily, only after a source is chosen.
- **Detection defaults:** threshold 0.65; "teddy bear" needs ≥ 0.8; if one box covers ≥ 60 % of the frame the frame is re-run with a 25 % gray margin. The model returns everything ≥ 0.05, the threshold is applied afterwards.
- **Text recognition (OCR):** switch in Settings, on by default, runs only on still frames (photo, paused video, paused camera), cancelled when playback resumes; real-time OCR was judged infeasible (shares the one ORT/WebGPU queue with detection). The engine gets the full-resolution frame (up to 4096 px): whole-frame pass plus an enlarged/native detail pass in overlapping pieces; boxes are rotated rectangles, crops are turned upright (upside-down retried). `ocr.ts` exports `stats` (what was fed). Korean + English only; measurements and every constant: [eval/05-ocr.md](eval/05-ocr.md) (bench: `eval/scripts/ocr_corpus.py`, `ocr_bench.mjs`). Camera asks for 1920 × 1080 (more pixels for small text).
- **Analysed information (popup):** one switch next to the title (Total / Current frame, always starts on Current frame) governs both halves: Current frame = treemap and text of the picture that stands still now; Total = cumulative treemap and the texts of all pictures read (`main.ts` keeps one `Frame` per still picture, playing ends the current one). There is no history list. A half without data collapses to a small note and the other half takes the room (`#tm-current[data-state]`, layout in [docs/grid.md](docs/grid.md)). Text from OCR is untrusted: always `textContent`.
- **Faces:** switch is off by default and turns on automatically when people are in the image. "Frustrated" is not an output of the model.
- **ORT rule:** never create a session while another one runs (crashes WebGPU for good). Always go through `exclusive()`.

## Known limitations

Scarves are detected as "tie" (COCO has no scarf class); lens flares in backlit video as "frisbee"; hard cuts and busy footage over-count; a few high-scoring side objects appear (for example a "bench"); expression ≠ emotion and accuracy is about two thirds on test data. Details: `eval/REPORT.md`. OCR: text under about 9 px high, vertical writing, curved text and strong perspective are unreliable; the recognizer often drops spaces between Hangul and Latin; measured only on generated pictures (`eval/05-ocr.md`).

## Licenses

Own code: MIT ([LICENSE](LICENSE), Paul Hoffstadt; covers only the code, not models or libraries). Third-party software, models and their licenses: [public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt), ONNX Runtime's own notices: `public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` (both linked on the home page). **Checked 2026-12-04, open items recorded in TODO.md:** D-FINE `obj2coco` weights (code and model card Apache-2.0, but Objects365 is academic-use only per objects365.org); HSEmotion weights (code Apache-2.0, trained on AffectNet = non-commercial dataset, no explicit weight license); MediaPipe `.task` bundle (Apache-2.0 on model cards, no written confirmation for the bundle); Font Awesome needs no extra step (keep the embedded comments). All acceptable only while the project stays non-commercial.
