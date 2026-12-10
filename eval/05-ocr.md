# V6: text recognition (OCR) — what was measured and why every constant is what it is

Engine: PP-OCRv5 (PaddleOCR, Apache-2.0) as ONNX in the shared ONNX Runtime: mobile text detection (4.8 MB) and the Korean + English mobile recognizer (13.4 MB). Still frames only (photo, paused video, paused camera). Real-time OCR was judged infeasible (it would share the one ORT/WebGPU queue with detection, which already runs about 26 times per second).

Measurement setup: Chrome with WebGPU on an Apple M4 Max, Vite dev server, `src/ocr.ts` called directly. Pictures: `eval/scripts/ocr_corpus.py` (18 generated pictures, ground truth known), bench: `eval/scripts/ocr_bench.mjs`. The corpus is synthetic (one font family, clean backgrounds, some JPEG noise); real signage, handwriting and glare are not covered.

## What the engine is fed (verified)

`ocr.ts` exposes `stats` (source size, frame copy size, every detection pass, crops). On a 4000 × 3000 photo: `source 4000x3000 → shot 4000x3000`, detection passes `×0.32` (whole frame) and `×1.00` (13 passes in all: pieces at native size). A 1280 × 720 camera frame: `×1.00` whole frame and `×2.00` in 6 overlapping pieces. A camera now delivers 1920 × 1080 (`getUserMedia` ideal, verified: `camera frame size: 1920x1080` with a fake device).

Before this round the frame was shrunk to at most 1280 px for detection (a 4000 px photo to 32 %) and copied at no more than 2560 px for the crops (64 %).

## Before / after (share of ground-truth characters found)

"Before" = the earlier pipeline (axis-aligned boxes, one detection pass at most 1280 px), scored with a Python reference of it (not kept in the repo). "After" = `ocr.ts`.

| picture | before | after |
|---|---|---|
| straight text | 100 % | 100 % |
| rotated 8°, 20°, 35°, 60°, −15° | 0 % | 100 % |
| rotated 90°, 180° | 0 % | 100 % |
| rotated 270° | 0 % | 94 % (one line split in two, all text present) |
| sheared (0.35) | 100 % | 100 % |
| perspective, mild / strong | 100 % / 4 % | 100 % / 100 % |
| 4000 × 3000 photo, text 14–18 px | 14 % | 100 % |
| 4000 × 3000 photo, text 10–13 px | 0 % | 99 % |
| 3000 × 2000 photo, text ≈ 9 px | 0 % | 83 % |
| 1280 × 720 camera frame, text 16 px / 11 px | 100 % / 96 % | 100 % / 96 % |
| tilted small block in a camera frame | 0 % | 100 % |
| **mean of 18** | **28.6 %** | **98.1 %** |

A full run takes 0.2–0.7 s per picture, 7–13 detection passes (WebGPU).

## Findings

**Mixed Korean + English.** The Korean + English recognizer reads mixed lines correctly (inline mixes, tight bilingual stacking, mixed sizes, blur, noise). Checked against the English-only recognizer, which reads Korean lines as garbage while scoring 0.96–0.98 on the Latin fragments of the same line: choosing "the surer of two models" per line would silently drop Korean, so no second recognizer was added. Test pictures with Helvetica or Avenir were wrong (those fonts have no Hangul); the Hangul in them was never drawn. What made one script vanish in real use is detection, not recognition: the detector works down to text about 9 px high (0.96 of the characters found at 9–14 px, 0.83 at 7–11 px, 0.19 at 4–7 px), so small lines of one script were lost when the frame was shrunk, while the larger script survived. Larger frames at native size and a 2× detail pass fix that. Known remaining effect: the recognizer often drops spaces between Hangul and Latin ("월요일휴관", "Wi-Fi비밀번호").

**Boxes.** Connected regions of the detection map, each wrapped in its smallest rotated rectangle (long side along the text), unclip 1.5, score threshold 0.6 inside the rectangle (PaddleOCR defaults). Crops are cut from the full-resolution copy with an affine transform (rotation + scale), so rotated and sheared lines come out upright. Upside-down is tried when the upright read scores below 0.85 (REC_RETRY) and the surer reading is kept. Not handled: vertical writing with upright characters, strong perspective beyond what a rectangle approximates, curved text.

**Passes.** Pass 1: the whole frame fitted into one model input (≤ 1280 px). Pass 2: the frame at full size or enlarged so its long side is 2560 px (at most ×3, at most 4096 px), cut into 1280 px pieces with 256 px overlap. Of overlapping boxes from different passes the one whose height in the model input is closest to 32 px wins (DET_IDEAL_H): the detector reads best there. Keeping the biggest box (first version) let coarse pass-1 boxes beat the accurate detail boxes: 72 % instead of 100 % on the 14 px photo. A box kept first only because it is "ideal sized" must not eliminate a much larger box that contains it (a size-normalized overlap test did exactly that: 64 % on straight text, reverted; a box now only drops a bigger one if both are within 3× in area). Pieces of one line cut by a piece border are joined; short stumps that still touch a border are dropped.

**False positives on photos without text.** 20 photos (animals, cars, people; local `eval/fixtures/objects`, not in git): the first version read text on 7 (junk such as "unab" from a 11 × 6 px speck, lone "." and "•"). Now: boxes at least 8 px per side, at least one letter/digit/Hangul in the text, and confidence tied to length (≥ 0.9 always, ≥ 0.85 from 3 characters, ≥ 0.65 from 5). Result: 4 of 20 read anything ("acer" on a laptop, "NCP", some bicycle signage, "SIONG"). Cost: the corpus mean moved from 98.4 % to 98.1 %.

## Constants (src/ocrCore.ts)

| constant | value | measured / reason |
|---|---|---|
| DET_TILE / DET_OVERLAP | 1280 / 256 | largest model input that stays within WebGPU buffer sizes; the overlap is larger than the height of a text line, so a line is whole in one piece |
| DET_DETAIL_SIDE / MAX_SCALE / CAP | 2560 / ×3 / 4096 | 2× enlarging gave +6 points at 7–11 px text; the cap bounds memory and passes |
| DET_BITMAP / DET_BOX / UNCLIP | 0.3 / 0.6 / 1.5 | PaddleOCR defaults for this model |
| DET_IDEAL_H | 32 | see "Passes" |
| REC_H / REC_W_STEP / REC_W_MAX | 48 / 32 / 1600 | model input height; widths in steps of 32 keep the number of WebGPU shapes small |
| REC_RETRY | 0.85 | upside-down only when unsure (it doubles the work for that line) |
| accept() | see above | false-positive check |
| MIN_BOX (ocr.ts) | 8 px | smallest text the model reads (see Findings) |
| SHOT_MAX (ocr.ts) | 4096 | memory (4096 × 3072 canvas); beyond that the frame is scaled |
| MAX_LINES (ocr.ts) | 100 | largest first |

## Limits

- Text under about 9 px high is unreliable at any scale (information is missing, not the model).
- Horizontal and tilted lines only; vertical writing, curved text and strong perspective are approximated or missed.
- A line is cut at a piece border only if it is longer than a detail piece (1280 px in the enlarged frame); then the pieces are joined.
- WASM fallback: no enlarging (too slow); native-size pieces only.
- One picture of the corpus has a split line (rot270). Nothing was measured on real photographs of signs, handwriting, glare or low light.
