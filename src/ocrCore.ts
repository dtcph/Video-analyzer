/**
 * Pre- and post-processing of the PP-OCRv5 pipeline (PaddleOCR, Apache-2.0), without any DOM or ONNX dependency.
 *   detection  : image → probability map of text regions (DB, mobile) → boxes
 *   recognition: one line crop → per-step class probabilities (CTC) → text
 * The constants follow the PaddleOCR defaults for these two models.
 */

/** A text box: rectangle of w × h around (cx, cy), turned by `a` radians (the long side w runs along the text). */
export interface Quad { cx: number; cy: number; w: number; h: number; a: number; score: number }
/** A box from one detection pass: `scale` = model-input pixels per frame pixel of that pass, `seam` = cut by a piece border. */
export type Found = Quad & { scale?: number; seam?: boolean };
export interface OcrLine { text: string; score: number; x: number; y: number; w: number; h: number }

/** Detection works on pieces of at most this many model-input pixels per side (multiples of 32 after padding). */
export const DET_TILE = 1280;
/** Neighbouring pieces overlap by this many pixels so a line cut by one piece is whole in the next. */
export const DET_OVERLAP = 256;
/** The detail pass scales the image so its longest side is this large (small text gets more pixels), at most ×3 ... */
export const DET_DETAIL_SIDE = 2560;
export const DET_DETAIL_MAX_SCALE = 3;
/** ... and never beyond this (memory). */
export const DET_DETAIL_CAP = 4096;
/** Pixels of the probability map above this belong to text. */
export const DET_BITMAP = 0.3;
/** A box is kept when the mean probability inside it is at least this. */
export const DET_BOX = 0.6;
/** The detector reads text best when a box is about this tall in the model input; of overlapping boxes from different passes the one closest to it wins. */
export const DET_IDEAL_H = 32;
/** DB shrinks every region; each box grows by area × UNCLIP / perimeter on every side. */
export const UNCLIP = 1.5;
/** Recognition: fixed line height, widths are rounded up to a multiple of this (fewer distinct shapes for WebGPU). */
export const REC_H = 48;
export const REC_W_STEP = 32;
export const REC_W_MAX = 1600;
/** Lines whose mean character probability is lower are dropped. */
export const REC_MIN = 0.5;
/**
 * Specks and textures in photos are read as a few characters with middling scores; real text scores high, and the
 * shorter the read the surer it has to be: ≥ 0.9 always, ≥ 0.85 from 3 characters, ≥ 0.65 from 5 characters.
 * Punctuation alone is never text.
 */
export function accept(text: string, score: number): boolean {
  if (!/[\p{L}\p{N}]/u.test(text)) return false;
  const n = [...text].length;
  return score >= 0.9 || (score >= 0.85 && n >= 3) || (score >= 0.65 && n >= 5);
}
/** A line read upside down is only tried when the upright reading scored below this. */
export const REC_RETRY = 0.85;

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/** Model inputs are padded up to a multiple of 32. */
export const pad32 = (v: number): number => Math.max(32, Math.ceil(v / 32) * 32);

/** Start offsets of pieces of `tile` covering `len` with at least `overlap` between neighbours. */
export function tileStarts(len: number, tile: number, overlap: number): number[] {
  if (len <= tile) return [0];
  const n = Math.ceil((len - overlap) / (tile - overlap));
  return Array.from({ length: n }, (_, i) => Math.round((i * (len - tile)) / (n - 1)));
}

/** RGBA pixels → float32 CHW, ImageNet mean/std. */
export function toDetInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const n = w * h, out = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4)
    for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[p + c] / 255 - MEAN[c]) / STD[c];
  return out;
}

/** Convex hull (monotone chain) of points given as [x0, y0, x1, y1, …]; returns the same layout. */
function hull(pts: number[]): number[] {
  const n = pts.length / 2, idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => pts[2 * i] - pts[2 * j] || pts[2 * i + 1] - pts[2 * j + 1]);
  const cross = (o: number, a: number, b: number): number =>
    (pts[2 * a] - pts[2 * o]) * (pts[2 * b + 1] - pts[2 * o + 1]) - (pts[2 * a + 1] - pts[2 * o + 1]) * (pts[2 * b] - pts[2 * o]);
  const h: number[] = [];
  for (const pass of [0, 1]) {
    const start = h.length;
    for (const i of pass ? [...idx].reverse() : idx) {
      while (h.length - start >= 2 && cross(h[h.length - 2], h[h.length - 1], i) <= 0) h.pop();
      h.push(i);
    }
    h.pop();
  }
  return h.flatMap((i) => [pts[2 * i], pts[2 * i + 1]]);
}

/** Smallest rotated rectangle around a convex hull (one side lies on a hull edge), long side first. */
function minAreaRect(h: number[]): Omit<Quad, "score"> {
  const n = h.length / 2;
  let best = { area: Infinity, a: 0, u0: 0, u1: 0, v0: 0, v1: 0 };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ex = h[2 * j] - h[2 * i], ey = h[2 * j + 1] - h[2 * i + 1], len = Math.hypot(ex, ey);
    if (!len) continue;
    const c = ex / len, s = ey / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const u = h[2 * k] * c + h[2 * k + 1] * s, v = -h[2 * k] * s + h[2 * k + 1] * c;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) best = { area, a: Math.atan2(s, c), u0, u1, v0, v1 };
  }
  let { a } = best, w = best.u1 - best.u0, h2 = best.v1 - best.v0;
  const um = (best.u0 + best.u1) / 2, vm = (best.v0 + best.v1) / 2, c = Math.cos(a), s = Math.sin(a);
  const cx = um * c - vm * s, cy = um * s + vm * c;
  if (h2 > w) { [w, h2] = [h2, w]; a += Math.PI / 2; }
  a = Math.atan2(Math.sin(a), Math.cos(a)); // (-π, π]
  if (a > Math.PI / 2) a -= Math.PI; else if (a <= -Math.PI / 2) a += Math.PI; // a rectangle is the same turned by 180°
  return { cx, cy, w, h: h2, a };
}

/** True when (x, y) lies inside the quad grown by `tol` pixels. */
export function inside(q: Quad, x: number, y: number, tol = 0): boolean {
  const dx = x - q.cx, dy = y - q.cy, c = Math.cos(q.a), s = Math.sin(q.a);
  return Math.abs(dx * c + dy * s) <= q.w / 2 + tol && Math.abs(-dx * s + dy * c) <= q.h / 2 + tol;
}

/** The four corners as [x0, y0, …]. */
export function corners(q: Quad): number[] {
  const c = Math.cos(q.a), s = Math.sin(q.a), out: number[] = [];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const du = (u * q.w) / 2, dv = (v * q.h) / 2;
    out.push(q.cx + du * c - dv * s, q.cy + du * s + dv * c);
  }
  return out;
}

export function bounds(q: Quad): { x: number; y: number; w: number; h: number } {
  const p = corners(q), xs = [p[0], p[2], p[4], p[6]], ys = [p[1], p[3], p[5], p[7]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * Text boxes (rotated rectangles, in map pixels) from the probability map: connected regions above DET_BITMAP, each
 * wrapped in its smallest rotated rectangle, scored by the mean probability inside it and grown by the unclip distance.
 * Rotated and sheared lines get a box that follows them; strong perspective is approximated by the rectangle.
 */
export function findBoxes(prob: Float32Array, w: number, h: number): Quad[] {
  const bit = new Uint8Array(w * h);
  for (let i = 0; i < bit.length; i++) bit[i] = prob[i] > DET_BITMAP ? 1 : 0;
  const queue = new Int32Array(w * h), minX = new Int32Array(h).fill(w), maxX = new Int32Array(h).fill(-1), out: Quad[] = [];
  for (let start = 0; start < bit.length; start++) {
    if (!bit[start]) continue;
    let head = 0, tail = 0, y0 = h, y1 = 0;
    queue[tail++] = start; bit[start] = 0;
    while (head < tail) {
      const p = queue[head++], x = p % w, y = (p - x) / w;
      if (x < minX[y]) minX[y] = x;
      if (x > maxX[y]) maxX[y] = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (bit[q]) { bit[q] = 0; queue[tail++] = q; }
      }
    }
    const pts: number[] = [];
    for (let y = y0; y <= y1; y++) if (maxX[y] >= 0) pts.push(minX[y], y, minX[y], y + 1, maxX[y] + 1, y, maxX[y] + 1, y + 1);
    for (let y = y0; y <= y1; y++) { minX[y] = w; maxX[y] = -1; }
    if (tail < 12) continue;
    const r = minAreaRect(hull(pts));
    if (Math.min(r.w, r.h) < 3) continue;
    // mean probability inside the (not yet grown) rectangle
    const bb = bounds({ ...r, score: 0 });
    let sum = 0, n = 0;
    for (let y = Math.max(0, Math.floor(bb.y)); y < Math.min(h, Math.ceil(bb.y + bb.h)); y++)
      for (let x = Math.max(0, Math.floor(bb.x)); x < Math.min(w, Math.ceil(bb.x + bb.w)); x++)
        if (inside({ ...r, score: 0 }, x + 0.5, y + 0.5)) { sum += prob[y * w + x]; n++; }
    const score = n ? sum / n : 0;
    if (score < DET_BOX) continue;
    const d = (r.w * r.h * UNCLIP) / (2 * (r.w + r.h));
    out.push({ ...r, w: r.w + 2 * d, h: r.h + 2 * d, score });
  }
  return out;
}

/** Share of the quad's area that lies inside `other` (sampled on a grid). */
function coverage(q: Quad, other: Quad): number {
  const c = Math.cos(q.a), s = Math.sin(q.a);
  let hit = 0, n = 0;
  for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) {
    const u = ((i + 0.5) / 9 - 0.5) * q.w, v = ((j + 0.5) / 4 - 0.5) * q.h;
    if (inside(other, q.cx + u * c - v * s, q.cy + u * s + v * c, 1)) hit++;
    n++;
  }
  return hit / n;
}

/**
 * True when `q` is the same text as the better box `k`: q lies mostly inside k, or k lies mostly inside q and the two
 * are of similar size (a much smaller box inside q is another, finer reading, not a duplicate of q).
 */
function duplicate(q: Quad, k: Quad): boolean {
  if (coverage(q, k) >= 0.6) return true;
  const ratio = (q.w * q.h) / (k.w * k.h);
  return ratio < 3 && coverage(k, q) >= 0.6;
}

/**
 * Boxes of several detection passes → one list. Pieces of one line that different tiles cut apart (`seam` set) are
 * joined into one box along the line; then of two boxes on the same text the one found at the better resolution is kept.
 */
export function combine(boxes: Found[]): Found[] {
  const list = boxes.map((b) => ({ ...b }));
  for (let again = true; again;) {
    again = false;
    outer: for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const p = list[i], q = list[j];
      if (!(p.seam || q.seam) || Math.abs(Math.atan2(Math.sin(p.a - q.a), Math.cos(p.a - q.a))) > 0.1) continue;
      const hmin = Math.min(p.h, q.h);
      if (hmin / Math.max(p.h, q.h) < 0.7) continue;
      const c = Math.cos(p.a), s = Math.sin(p.a), uc = (b: Quad): number => b.cx * c + b.cy * s, vc = (b: Quad): number => -b.cx * s + b.cy * c;
      if (Math.abs(vc(p) - vc(q)) > 0.3 * hmin) continue; // not on one line
      const gap = Math.abs(uc(p) - uc(q)) - (p.w + q.w) / 2;
      if (gap > 0.3 * hmin) continue; // not touching
      const u0 = Math.min(uc(p) - p.w / 2, uc(q) - q.w / 2), u1 = Math.max(uc(p) + p.w / 2, uc(q) + q.w / 2);
      const v0 = Math.min(vc(p) - p.h / 2, vc(q) - q.h / 2), v1 = Math.max(vc(p) + p.h / 2, vc(q) + q.h / 2);
      const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
      list[i] = { cx: um * c - vm * s, cy: um * s + vm * c, w: u1 - u0, h: v1 - v0, a: p.a, score: Math.max(p.score, q.score), seam: p.seam && q.seam, scale: p.scale };
      list.splice(j, 1);
      again = true;
      break outer;
    }
  }
  const kept: Found[] = [];
  const off = (b: Found): number => Math.abs(Math.log((b.h * (b.scale ?? 1)) / DET_IDEAL_H));
  for (const q of [...list].sort((a, b) => off(a) - off(b) || b.w * b.h - a.w * a.h))
    if (!kept.some((k) => duplicate(q, k))) kept.push(q);
  // a short stump that still touches a piece border was not joined to a neighbour: the border cut text, no line
  return kept.filter((b) => !(b.seam && b.w < 3 * b.h));
}

/** Width of the recognition input for a crop of w × h (aspect ratio kept at REC_H, rounded up, limited). */
export function recWidth(w: number, h: number): number {
  const scaled = Math.min(REC_W_MAX, Math.max(REC_H / 3, Math.ceil((REC_H * w) / h)));
  return Math.min(REC_W_MAX, Math.ceil(scaled / REC_W_STEP) * REC_W_STEP);
}

/** RGBA pixels of a crop (REC_H high) → float32 CHW in [-1, 1]. Padding pixels must already be mid-gray. */
export function toRecInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const n = w * h, out = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4)
    for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[p + c] / 255 - 0.5) / 0.5;
  return out;
}

/**
 * Greedy CTC decoding of [steps × classes] probabilities. Class 0 is the blank, 1…N the dictionary lines, N + 1 the
 * space. Text is returned in composed form (NFC); the score is the mean probability of the kept characters.
 */
export function decodeCtc(probs: ArrayLike<number>, steps: number, classes: number, dict: string[]): { text: string; score: number } {
  let text = "", sum = 0, n = 0, last = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0, bp = -1;
    for (let c = 0; c < classes; c++) { const v = probs[t * classes + c]; if (v > bp) { bp = v; best = c; } }
    if (best !== 0 && best !== last) {
      text += best <= dict.length ? dict[best - 1] : " ";
      sum += bp; n++;
    }
    last = best;
  }
  return { text: text.normalize("NFC").trim(), score: n ? sum / n : 0 };
}

/** Reading order: rows from top to bottom (lines whose vertical centres lie within half a line height share a row), then left to right. */
export function readingOrder<T extends { x: number; y: number; h: number }>(lines: T[]): T[] {
  const byY = [...lines].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: T[][] = [];
  for (const l of byY) {
    const row = rows.find((r) => Math.abs(r[0].y + r[0].h / 2 - (l.y + l.h / 2)) < Math.min(r[0].h, l.h) / 2);
    if (row) row.push(l); else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}
