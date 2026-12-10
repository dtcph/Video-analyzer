import { getLang, onLang, t } from "./i18n";
import { label } from "./labels";
import { squarify, unitGrid, type Item, type Rect } from "./treemap";
import { fitLabel, type Fit } from "./treemapLabel";

const SHADES = ["#F072F2", "#05AFF2", "#F291BF", "#5E6061", "#05DBF2", "#05F2AF"];
const LIGHT = 99; // text stays white on every colour (design rule)
const ANIMALS = new Set(["bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"]);
const $ = (id: string): HTMLElement => document.getElementById(id)!;

/**
 * The analysed-information screen. One switch decides what both halves show:
 *   Current frame (default on every opening): the objects and the text of the picture that stands still now
 *   Total: everything so far: the cumulative treemap and the texts of all pictures read
 * A half without data falls back to a small note and the other half takes the room (CSS: #tm-current[data-state]).
 */
let mode: "total" | "current" = "current";
let last: [Map<string, number>, Map<string, number>] = [new Map(), new Map()];
const nodes = new Map<string, HTMLElement>();

/** What the text reader is doing for the current picture. */
export type ScanStatus = "off" | "idle" | "loading" | "reading" | "done" | "none" | "failed";
/** The text of one still picture (photo, paused video, paused camera). */
export interface TextEntry { kind: "image" | "video" | "camera"; time: string; text: string }
let scan: { status: ScanStatus; text: string | null; error: string } = { status: "idle", text: null, error: "" };
let texts: TextEntry[] = [];

export const isOpen = (): boolean => !$("tm").hidden;

export function setScan(status: ScanStatus, text: string | null, error = ""): void {
  scan = { status, text, error };
  redraw();
}

/** Every text read so far, newest first (the current picture's too). */
export function setTexts(list: TextEntry[]): void {
  texts = list;
  redraw();
}

function redraw(): void {
  if (!isOpen()) return;
  refresh();
  drawMap(); // text arriving or leaving resizes the treemap
}

/** Objects shown by the switch. */
const shown = (): Map<string, number> => (mode === "total" ? last[0] : last[1]);
const hasObjects = (): boolean => shown().size > 0;
const hasText = (): boolean => (mode === "total" ? texts.length > 0 : !!scan.text);

/** Message for a text half without text. Reading and loading only concern the current picture. */
function scanMessage(): string {
  const busy: Partial<Record<ScanStatus, string>> = { loading: t("ocr.loading"), reading: t("ocr.reading"), failed: t("ocr.failed", { e: scan.error }) };
  if (mode === "total") return busy[scan.status] ?? (scan.status === "off" ? t("ocr.off") : t("ocr.none"));
  return busy[scan.status] ?? { off: t("ocr.off"), idle: t("ocr.idle"), none: t("ocr.none"), done: t("ocr.none") }[scan.status as "off" | "idle" | "none" | "done"];
}

const kindLabel = (e: TextEntry): string => e.kind === "image" ? t("ocr.image") : e.kind === "camera" ? t("ocr.camera") : t("ocr.video", { t: e.time });

/** Text half: the current text as it is; Total: one block per picture with its label. */
function renderText(): void {
  const box = $("ocr-text");
  if (mode === "current") { box.replaceChildren(scan.text ?? ""); return; } // recognised text is untrusted: never as HTML
  box.replaceChildren(...texts.map((e) => {
    const item = document.createElement("div"), head = document.createElement("span"), body = document.createElement("div");
    item.className = "scan-entry"; head.className = "scan-label"; body.className = "scan-text";
    head.textContent = kindLabel(e); body.textContent = e.text;
    item.append(head, body);
    return item;
  }));
}

/**
 * Which halves have data decides the layout.
 *   both → treemap and text · text only → small "no data" note + big text · treemap only → big treemap + small note ·
 *   neither → one message
 */
function refresh(): void {
  const tree = hasObjects(), text = hasText();
  const state = tree && text ? "both" : text ? "text" : tree ? "tree" : "none";
  $("tm-current").dataset.state = state;
  $("tm-objects").hidden = state === "none";
  $("tm-scan").hidden = state === "none";
  $("tm-none").hidden = state !== "none";
  $("tm-objects-body").hidden = !tree;
  $("tm-objects-empty").hidden = tree;
  $("ocr-text").hidden = !text;
  $("ocr-empty").hidden = text;
  if (text) renderText(); else $("ocr-status").textContent = scanMessage();
  const busy = scan.status === "loading" || scan.status === "reading" || scan.status === "failed";
  $("tm-none").textContent = busy ? scanMessage() : t("tm.bothEmpty");
}

function setMode(m: typeof mode): void {
  mode = m;
  $("tm-total").classList.toggle("on", m === "total");
  $("tm-cur").classList.toggle("on", m === "current");
  $("tm-total").setAttribute("aria-pressed", String(m === "total"));
  $("tm-cur").setAttribute("aria-pressed", String(m === "current"));
  redraw();
}

export function openTreemap(): void {
  $("tm").hidden = false;
  (document.activeElement as HTMLElement | null)?.blur();
  $("tm-panel").focus({ preventScroll: true });
  setMode("current"); // always starts on the current frame
  updateTreemap(...last);
}

export function closeTreemap(): void { $("tm").hidden = true; $("tm-tip").hidden = true; nodes.clear(); $("tm-map").innerHTML = ""; }

export function initTreemap(): void {
  $("tm-close").onclick = closeTreemap;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) closeTreemap(); });
  $("tm-total").onclick = () => setMode("total");
  $("tm-cur").onclick = () => setMode("current");
  window.addEventListener("resize", () => drawMap());
  onLang(redraw);
  $("tm-map").addEventListener("pointermove", showTip);
  $("tm-map").addEventListener("pointerdown", showTip);
  $("tm-map").addEventListener("pointerleave", () => { $("tm-tip").hidden = true; });
}

/** Tooltip at the pointer while it is over one of the unit parts ("1 Person"). */
function showTip(e: PointerEvent): void {
  const tip = $("tm-tip"), unit = (e.target as HTMLElement).closest<HTMLElement>(".unit");
  tip.hidden = !unit;
  if (!unit) return;
  const key = unit.closest<HTMLElement>(".cell")!.dataset.key!;
  const counter = key === "person" ? "명" : ANIMALS.has(key) ? "마리" : "개";
  tip.textContent = t("tm.unit", { n: label(key), c: getLang() === "ko" ? counter : "" });
  const gap = 16, w = tip.offsetWidth, h = tip.offsetHeight; // stay inside the window
  tip.style.left = `${e.clientX + gap + w > innerWidth ? e.clientX - gap - w : e.clientX + gap}px`;
  tip.style.top = `${e.clientY + gap + h > innerHeight ? e.clientY - gap - h : e.clientY + gap}px`;
}

/**
 * Areas are proportional to the counts. Only if a title would not fit even at the smallest type step,
 * that box is enlarged step by step until it does.
 */
function layout(items: Item[], w: number, h: number, border: number): { rect: Rect; fit: Fit | null }[] {
  const weight = new Map(items.map((i) => [i.key, i.value]));
  const count = new Map(weight);
  for (let pass = 0; ; pass++) {
    const out = squarify(items.map((i) => ({ ...i, value: weight.get(i.key)! })), w, h)
      .map((rect) => ({ rect, fit: fitLabel(rect.label, count.get(rect.key)!, rect.w - 2 * border, rect.h - 2 * border) }));
    const tight = out.filter((o) => !o.fit);
    if (!tight.length || tight.length === out.length || pass === 40) return out;
    for (const o of tight) weight.set(o.rect.key, weight.get(o.rect.key)! * 1.2);
  }
}

/** Live update of the current view (the objects arrive from main.ts several times a second). */
export function updateTreemap(total: Map<string, number>, current: Map<string, number>): void {
  last = [total, current];
  redraw();
}

/** Cells glide to their new position and size (300 ms ease-in-out, see CSS). */
function drawMap(): void {
  if (!isOpen() || !hasObjects()) return;
  const [total, current] = last;
  const map = $("tm-map");
  const data = mode === "total" ? total : current;
  const border = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rule"));
  const items = [...data].map(([key, value]) => ({ key, label: label(key), value }));
  const cells = layout(items, map.clientWidth, map.clientHeight, border);
  let empty = map.querySelector<HTMLElement>(".empty");
  if (!cells.length) {
    for (const n of nodes.values()) n.remove();
    nodes.clear();
    $("tm-tip").hidden = true;
    if (!empty) { empty = document.createElement("div"); empty.className = "empty"; map.appendChild(empty); }
    empty.textContent = t("tm.empty");
    return;
  }
  empty?.remove();
  const live = new Set(cells.map((c) => c.rect.key));
  for (const [k, n] of nodes) if (!live.has(k)) { n.remove(); nodes.delete(k); $("tm-tip").hidden = true; }
  cells.forEach(({ rect: r, fit }, i) => {
    let n = nodes.get(r.key);
    if (!n) {
      n = document.createElement("div"); n.className = "cell"; n.dataset.key = r.key;
      n.innerHTML = `<div class="units"></div><div class="title"></div>`;
      map.appendChild(n); nodes.set(r.key, n);
    }
    const value = data.get(r.key)!, shade = Math.min(i, SHADES.length - 1);
    n.classList.toggle("top", i === 0);
    n.classList.toggle("light", i > 0 && shade >= LIGHT);
    n.setAttribute("aria-label", `${r.label}: ${value}`);
    Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, backgroundColor: SHADES[shade] });
    renderUnits(n.querySelector<HTMLElement>(".units")!, value, r.w, r.h);
    renderTitle(n.querySelector<HTMLElement>(".title")!, fit, r.label, value);
  });
}

/** One part per counted object. Rebuilt only when the division changes, so hovering survives live updates. */
function renderUnits(box: HTMLElement, value: number, w: number, h: number): void {
  const parts = unitGrid(value, w, h);
  const signature = parts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(";");
  if (box.dataset.signature === signature) return;
  box.dataset.signature = signature;
  box.replaceChildren(...parts.map((p) => {
    const u = document.createElement("i"); u.className = "unit";
    Object.assign(u.style, { left: `${p.x}%`, top: `${p.y}%`, width: `${p.w}%`, height: `${p.h}%` });
    return u;
  }));
}

function renderTitle(box: HTMLElement, fit: Fit | null, name: string, value: number): void {
  box.classList.toggle("vertical", !!fit?.vertical);
  box.hidden = !fit; // no room at all (tiny window): the tooltip still names the box
  if (!fit) return;
  Object.assign(box.style, { fontSize: `${fit.size}px`, lineHeight: `${fit.line}px`, padding: `${fit.pad}px` });
  const html = `<b>${(fit.count === null ? [`${name} ${value}`] : fit.lines).join("<br>")}</b>${fit.count === null ? "" : `<span>${fit.count}</span>`}`;
  if (box.innerHTML !== html) box.innerHTML = html;
}
