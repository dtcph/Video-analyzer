/**
 * Text recognition (Korean + English) for still frames only: PP-OCRv5 mobile detection + Korean/English recognition
 * (PaddleOCR, Apache-2.0) in the shared ONNX Runtime. Models load on first use; every run goes through exclusive()
 * (see ort.ts), one piece at a time, so a resumed video can interleave its own analysis and cancel the rest.
 *
 * What the engine sees (eval: V6 follow-up): the frame is copied at its full resolution (up to SHOT_MAX per side).
 *   - detection pass 1: the whole frame, fitted into one model input (large text, overall layout)
 *   - detection pass 2 ("detail"): the frame at full or enlarged size, cut into overlapping pieces, so small text
 *     keeps its pixels instead of being shrunk with the rest of the frame
 *   - recognition: every line is cut out of the full-resolution copy (rotated upright), upside-down tried when unsure
 */
import type * as Ort from "onnxruntime-web/jspi";
import { createSession, exclusive, getOrt, type OrtModule } from "./ort";
import {
  DET_DETAIL_CAP, DET_DETAIL_MAX_SCALE, DET_DETAIL_SIDE, DET_OVERLAP, DET_TILE, REC_H, REC_RETRY, accept, bounds,
  combine, decodeCtc, findBoxes, pad32, readingOrder, recWidth, tileStarts, toDetInput, toRecInput, type Found,
  type OcrLine, type Quad,
} from "./ocrCore";

export type { OcrLine } from "./ocrCore";

const BASE = `${import.meta.env.BASE_URL}models/`;
export const DET_URL = `${BASE}ppocrv5_mobile_det.onnx`;
export const REC_URL = `${BASE}ppocrv5_korean_mobile_rec.onnx`;
export const DICT_URL = `${BASE}ppocrv5_korean_dict.txt`;
/** At most this many lines are read per frame (largest first); a frame full of tiny text would take too long. */
const MAX_LINES = 100;
/** The frame is copied at most this large per side before detection and cropping (memory). */
export const SHOT_MAX = 4096;
/** Boxes smaller than this (pixels of the frame) are not text worth reading. */
const MIN_BOX = 8;

/** What the last run was fed with (read by tests and eval pages): sizes in pixels. */
export const stats = {
  source: [0, 0], shot: [0, 0],
  passes: [] as { scale: number; region: [number, number]; input: [number, number] }[],
  crops: { count: 0, minH: 0, flipped: 0 },
  /** every box that was read, kept or dropped (for tests): frame pixels, angle in degrees */
  boxes: [] as { x: number; y: number; w: number; h: number; angle: number; seam: boolean; text: string; score: number }[],
};

let ort: OrtModule | undefined, det: Ort.InferenceSession | undefined, rec: Ort.InferenceSession | undefined;
let dict: string[] = [], loading: Promise<void> | undefined, backend: "webgpu" | "wasm" = "webgpu";

/** Loads both models and the character list (once). A failed load can be retried by calling again. */
export function loadOcr(): Promise<void> {
  loading ??= (async () => {
    ort = await getOrt();
    const text = await (await fetch(DICT_URL)).text();
    dict = text.replace(/\r/g, "").split("\n");
    if (dict[dict.length - 1] === "") dict.pop(); // one character per line, trailing newline
    const d = await createSession(DET_URL);
    det = d.session; backend = d.backend;
    rec = (await createSession(REC_URL)).session;
  })().catch((e) => { loading = undefined; throw e; });
  return loading;
}

const canvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement("canvas");
  return [c, c.getContext("2d", { willReadFrequently: true })!];
};
const [shot, shotCx] = canvas(), [detC, detCx] = canvas(), [recC, recCx] = canvas();
const PAD = "rgb(124,116,104)"; // the ImageNet mean: becomes ≈ 0 in the model input

/** One detection run over `region` of the frame (frame pixels) drawn at `scale`; boxes come back in frame pixels. */
async function detectRegion(rx: number, ry: number, rw: number, rh: number, scale: number, edges: [boolean, boolean, boolean, boolean]): Promise<Found[]> {
  const dw = rw * scale, dh = rh * scale, cw = pad32(Math.ceil(dw)), ch = pad32(Math.ceil(dh));
  detC.width = cw; detC.height = ch;
  detCx.fillStyle = PAD; detCx.fillRect(0, 0, cw, ch);
  detCx.imageSmoothingQuality = "high";
  detCx.drawImage(shot, rx, ry, rw, rh, 0, 0, dw, dh);
  stats.passes.push({ scale, region: [Math.round(rw), Math.round(rh)], input: [cw, ch] });
  const input = toDetInput(detCx.getImageData(0, 0, cw, ch).data, cw, ch);
  const map = await exclusive(() => det!.run({ [det!.inputNames[0]]: new ort!.Tensor("float32", input, [1, 3, ch, cw]) }));
  const prob = map[det!.outputNames[0]].data as Float32Array;
  const [l, t, r, b] = edges, near = 6;
  return findBoxes(prob, cw, ch)
    .filter((q) => q.cx < dw && q.cy < dh) // not in the padding
    .map((q) => {
      const bb = bounds(q);
      const seam = (l && bb.x < near) || (t && bb.y < near) || (r && bb.x + bb.w > dw - near) || (b && bb.y + bb.h > dh - near);
      return { ...q, cx: rx + q.cx / scale, cy: ry + q.cy / scale, w: q.w / scale, h: q.h / scale, seam, scale };
    });
}

/** Reads one box: cut out of the full-resolution copy, turned upright (optionally by a further half turn). */
async function readBox(q: Quad, flip: boolean): Promise<{ text: string; score: number }> {
  const full = recWidth(q.w, q.h), cw = Math.min(full, Math.max(1, Math.ceil((REC_H * q.w) / q.h)));
  recC.width = full; recC.height = REC_H;
  recCx.setTransform(1, 0, 0, 1, 0, 0);
  recCx.fillStyle = "rgb(128,128,128)"; recCx.fillRect(0, 0, full, REC_H); // padding normalises to ≈ 0
  recCx.imageSmoothingQuality = "high";
  recCx.save();
  recCx.beginPath(); recCx.rect(0, 0, cw, REC_H); recCx.clip();
  recCx.translate(cw / 2, REC_H / 2);
  if (flip) recCx.rotate(Math.PI);
  recCx.scale(cw / q.w, REC_H / q.h);
  recCx.rotate(-q.a);
  recCx.translate(-q.cx, -q.cy);
  recCx.drawImage(shot, 0, 0);
  recCx.restore();
  const x = toRecInput(recCx.getImageData(0, 0, full, REC_H).data, full, REC_H);
  const out = await exclusive(() => rec!.run({ [rec!.inputNames[0]]: new ort!.Tensor("float32", x, [1, 3, REC_H, full]) }));
  const o = out[rec!.outputNames[0]], [, steps, classes] = o.dims as number[];
  return decodeCtc(o.data as Float32Array, steps, classes, dict);
}

/**
 * Reads the text of one frame. Returns null when `cancelled()` became true meanwhile (new source, playback resumed,
 * switched off). Lines are in reading order, coordinates in source pixels.
 */
export async function recognise(src: HTMLImageElement | HTMLVideoElement, cancelled: () => boolean): Promise<OcrLine[] | null> {
  if (!det || !rec || !ort) return [];
  const W = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const H = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  if (!W || !H) return [];
  const k = Math.min(1, SHOT_MAX / Math.max(W, H)), sw = Math.round(W * k), sh = Math.round(H * k);
  shot.width = sw; shot.height = sh;
  shotCx.drawImage(src, 0, 0, sw, sh); // a paused video draws its frozen frame, at the size the source really has
  stats.source = [W, H]; stats.shot = [sw, sh]; stats.passes = []; stats.crops = { count: 0, minH: Infinity, flipped: 0 }; stats.boxes = [];

  // pass 1: the whole frame in one piece
  const long = Math.max(sw, sh), s0 = Math.min(1, DET_TILE / long);
  const found = await detectRegion(0, 0, sw, sh, s0, [false, false, false, false]);
  if (cancelled()) return null;
  // pass 2: the frame at full / enlarged size in overlapping pieces (small text keeps its pixels)
  let s1 = Math.min(DET_DETAIL_MAX_SCALE, Math.max(1, DET_DETAIL_SIDE / long));
  if (long * s1 > DET_DETAIL_CAP) s1 = DET_DETAIL_CAP / long;
  if (backend === "wasm") s1 = Math.min(s1, 1); // no enlarging on the slow fallback
  if (s1 > s0 * 1.05) {
    const xs = tileStarts(sw * s1, DET_TILE, DET_OVERLAP), ys = tileStarts(sh * s1, DET_TILE, DET_OVERLAP);
    for (const y0 of ys) for (const x0 of xs) {
      const tw = Math.min(DET_TILE, sw * s1 - x0), th = Math.min(DET_TILE, sh * s1 - y0);
      found.push(...(await detectRegion(x0 / s1, y0 / s1, tw / s1, th / s1, s1, [x0 > 0, y0 > 0, x0 + tw < sw * s1 - 1, y0 + th < sh * s1 - 1])));
      if (cancelled()) return null;
    }
  }

  const boxes = combine(found)
    .filter((q) => q.h >= MIN_BOX && q.w >= MIN_BOX)
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .slice(0, MAX_LINES);

  const lines: OcrLine[] = [];
  for (const q of boxes) {
    if (cancelled()) return null;
    let r = await readBox(q, false), flipped = false;
    if (r.score < REC_RETRY) { // upside down? keep whichever reading is surer
      const f = await readBox(q, true);
      if (f.score > r.score) { r = f; flipped = true; }
    }
    stats.boxes.push({ x: Math.round(q.cx), y: Math.round(q.cy), w: Math.round(q.w), h: Math.round(q.h), angle: Math.round((q.a * 180) / Math.PI), seam: !!(q as Found).seam, text: r.text, score: Math.round(r.score * 100) / 100 });
    stats.crops.count++; stats.crops.minH = Math.min(stats.crops.minH, q.h); if (flipped) stats.crops.flipped++;
    if (r.text && accept(r.text, r.score)) {
      const b = bounds(q);
      lines.push({ text: r.text, score: r.score, x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k });
    }
  }
  return readingOrder(lines);
}
