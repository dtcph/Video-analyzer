import {
  closeCompare,
  initCompare,
  openCompare,
  resetCompare,
  updateCompare,
} from "./compareModal";
import {
  detect,
  loadDetector,
  setMode,
  setThreshold,
  type Det,
} from "./detector";
import {
  annotate,
  clearFaces,
  loadFaces,
  refresh,
  type Emotion,
} from "./faces";
import { applyStatic, onLang, setLang, t } from "./i18n";
import { applyIcons, setIcon } from "./icons";
import { label } from "./labels";
import { loadOcr, recognise } from "./ocr";
import { rank, type Match } from "./scenes";
import { Tracker } from "./tracker";
import {
  closeTreemap,
  initTreemap,
  openTreemap,
  setScan,
  setTexts,
  updateTreemap,
  type ScanStatus,
  type TextEntry,
} from "./treemapModal";

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;
const img = $<HTMLImageElement>("img"),
  vid = $<HTMLVideoElement>("vid"),
  overlay = $<HTMLCanvasElement>("overlay");
const stage = $("stage"),
  status = $("status"),
  playBtn = $<HTMLButtonElement>("play");
const seek = $<HTMLInputElement>("seek"),
  time = $("time"),
  homeMsg = $("home-msg");
const ctx = overlay.getContext("2d")!;

applyStatic();
applyIcons();

/** Texts that change at runtime: re-evaluated whenever the language switches. */
const dynamic = new Map<HTMLElement, () => string>();
const setText = (e: HTMLElement, f: () => string): void => {
  dynamic.set(e, f);
  e.textContent = f();
};

type Kind = "none" | "image" | "video" | "camera";
let kind: Kind = "none";
let ready = false,
  threshold = 0.65,
  objectUrl: string | undefined,
  stream: MediaStream | undefined;
let cameras: MediaDeviceInfo[] = [],
  camIndex = 0;
let current = new Map<string, number>();
const tracker = new Tracker();
const history: Map<string, number>[] = [];
let lastRender = 0;
let facesOn = false,
  emotions = new Map<Det, Emotion | null>();
/** People & emotions: off per source, switched on by the first detected person until the user decides by hand. */
const facesBox = $<HTMLInputElement>("faces-on");
let facesAuto = true,
  faceRequest = 0,
  faceStatus = false;

/**
 * Text recognition (ocr.ts): on by default, still frames only (photo, paused video, paused camera), never while playing.
 * A newer request or a resumed playback cancels the one running; the key keeps one frame from being read twice.
 */
const ocrBox = $<HTMLInputElement>("ocr-on");
let ocrOn = true,
  ocrToken = 0,
  ocrKey = "",
  ocrFailed = false,
  ocrLoaded = false;
/**
 * Every still frame (photo, paused video, paused camera) is one `Frame` with the text read on it. The frame that stands
 * still right now is `frame` (analysed-information popup, "Current frame"); the texts of all frames are its "Total".
 * Playing ends the current frame.
 */
interface Frame extends Omit<TextEntry, "text"> {
  key: string;
  text: string | null;
}
const frames: Frame[] = [];
let frame: Frame | undefined;

const fmt = (s: number): string =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const el = (): HTMLImageElement | HTMLVideoElement =>
  kind === "image" ? img : vid;
const paused = (): boolean => kind === "image" || vid.paused;

const stillKey = (): string =>
  `${generation}:${kind === "image" ? 0 : vid.currentTime.toFixed(3)}`;

/** The frame that stands still now (created on first use); undefined while playing or without a source. */
function touchFrame(): Frame | undefined {
  if (kind === "none" || !paused()) return undefined;
  const key = stillKey();
  if (frame?.key !== key) {
    frame = { key, kind, time: fmt(vid.currentTime), text: null };
    frames.push(frame);
  }
  return frame;
}

/** All texts read so far, newest first; a text that repeats an older one exactly (a paused video that shows it for a while) is left out. */
function updateTexts(): void {
  const seen = new Set<string>(),
    list: TextEntry[] = [];
  for (const f of [...frames].reverse()) {
    if (!f.text || seen.has(f.text)) continue;
    seen.add(f.text);
    list.push({ kind: f.kind, time: f.time, text: f.text });
  }
  setTexts(list);
}

function scan(status: ScanStatus, error = ""): void {
  setScan(ocrOn ? status : "off", frame?.text ?? null, error);
}

/** Stops a running read (new source, playback resumed, switched off) and forgets which frame was read. */
function cancelOcr(): void {
  ocrToken++;
  ocrKey = "";
  scan("idle");
}

/** The picture moves on (playback resumed): its text stays in the total, the current frame starts empty. */
function endFrame(): void {
  frame = undefined;
  cancelOcr();
  updateTexts();
}

function scheduleOcr(): void {
  if (!ocrOn || ocrFailed || kind === "none" || !paused()) return;
  const src = el();
  const w = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  if (!w) return; // nothing decoded yet (a source that is just being replaced)
  const f = touchFrame()!;
  if (f.key === ocrKey) return;
  ocrKey = f.key;
  const token = ++ocrToken,
    gen = generation;
  const cancelled = (): boolean => token !== ocrToken || gen !== generation;
  void (async () => {
    try {
      if (!ocrLoaded) {
        scan("loading");
        await loadOcr();
        ocrLoaded = true;
        if (cancelled()) return;
      }
      scan("reading");
      const lines = await recognise(src, cancelled);
      if (!lines || cancelled()) return;
      f.text = lines.length ? lines.map((l) => l.text).join("\n") : null;
      scan(f.text ? "done" : "none");
      updateTexts();
    } catch (e) {
      if (cancelled()) return;
      ocrFailed = true; // no retry on every frame; switching text recognition off and on again tries again
      ocrKey = "";
      scan("failed", String(e));
    }
  })();
}

/* ---------- screens ---------- */
function go(screen: "home" | "analysis"): void {
  $("home").hidden = screen !== "home";
  $("analysis").hidden = screen !== "analysis";
  document.body.dataset.screen = screen; // the shared header shows back/status only on the analysis screen
  window.scrollTo(0, 0);
}

function stopSources(): void {
  vid.pause();
  vid.removeAttribute("src");
  vid.srcObject = null;
  vid.load();
  stream?.getTracks().forEach((t) => t.stop());
  stream = undefined;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
  img.removeAttribute("src");
}

function resetCounts(): void {
  frames.length = 0;
  frame = undefined;
  cancelOcr();
  updateTexts();
  clearFaces();
  emotions = new Map();
  tracker.reset();
  current = new Map();
  history.length = 0;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  render(true);
}

async function show(k: Kind): Promise<void> {
  ensureDetector();
  stopSources();
  kind = k;
  generation++;
  resetFaces();
  go("analysis");
  closeTreemap();
  resetCompare();
  img.hidden = k !== "image";
  vid.hidden = k === "image" || k === "none";
  const video = k === "video",
    cam = k === "camera";
  $("controls").hidden = k === "image";
  for (const id of ["back", "fwd", "reset", "seek", "time"])
    $(id).hidden = !video;
  playBtn.hidden = k === "image";
  await setMode(k === "image" ? "IMAGE" : "VIDEO");
  resetCounts();
  $("switch-cam").hidden = !cam || !canSwitch();
}

function backHome(): void {
  stopSources();
  kind = "none";
  generation++;
  resetFaces();
  resetCounts();
  go("home");
  $<HTMLInputElement>("file-media").value = "";
}

/* ---------- analysis ---------- */
function fitOverlay(w: number, h: number): void {
  overlay.width = w;
  overlay.height = h;
  const r = el().getBoundingClientRect(),
    s = stage.getBoundingClientRect();
  Object.assign(overlay.style, {
    width: `${r.width}px`,
    height: `${r.height}px`,
    left: `${r.left - s.left}px`,
    top: `${r.top - s.top}px`,
  });
}

/* Detection boxes as a heatmap of the score: unsure violet → pink → blue → cyan → green sure (colours read from the CSS palette).
   The scale starts at the confidence threshold set by the user (violet) and ends at 100 % (green). */
const HEAT = ["--violet", "--pink", "--blue", "--cyan", "--green"];
let heatRgb: [number, number, number][] | undefined;
function heatColor(score: number): string {
  heatRgb ??= HEAT.map((v) => {
    const h = getComputedStyle(document.documentElement).getPropertyValue(v).trim().replace("#", "");
    const x = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
  });
  const pos = Math.min(1, Math.max(0, (score - threshold) / Math.max(0.01, 1 - threshold))) * (HEAT.length - 1);
  const i = Math.min(HEAT.length - 2, Math.floor(pos)), f = pos - i;
  const [a, b] = [heatRgb[i], heatRgb[i + 1]];
  return `rgb(${[0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)).join(",")})`;
}

function draw(dets: Det[]): void {
  const tag = (d: Det): string => {
    const e = emotions.get(d);
    return e ? ` · ${t(`emo.${e}`)}` : "";
  };
  const lw = Math.max(1.5, overlay.width / 560),
    fs = Math.max(12, overlay.width / 55);
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
  ctx.lineWidth = lw;
  ctx.textBaseline = "top";
  for (const d of dets) {
    ctx.strokeStyle = heatColor(d.score);
    ctx.strokeRect(d.x, d.y, d.w, d.h);
    const t = `${label(d.name)} ${Math.round(d.score * 100)}%${tag(d)}`,
      tw = ctx.measureText(t).width + 10;
    ctx.fillStyle = "#000";
    ctx.fillRect(d.x, Math.max(0, d.y - fs - 6), tw, fs + 6);
    ctx.fillStyle = "#fff";
    ctx.fillText(t, d.x + 5, Math.max(0, d.y - fs - 6) + 3);
  }
}

/**
 * One analysis at a time: detection and the face stage share one ONNX runtime, and overlapping runs block it.
 * Results of a source that was replaced meanwhile are dropped; a paused frame (of the current source) that asked
 * meanwhile is analysed afterwards.
 */
let inflight = false,
  generation = 0,
  again = false;

async function process(): Promise<void> {
  if (inflight) {
    again ||= paused();
    return;
  }
  const src = el(),
    gen = generation;
  const w = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const h =
    src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  if (!w || !h) return;
  inflight = true;
  try {
    await analyseFrame(src, gen, w, h);
  } finally {
    inflight = false;
  }
  if (again) {
    again = false;
    if (paused()) await process();
  } // also for a source opened meanwhile
}

async function analyseFrame(
  src: HTMLImageElement | HTMLVideoElement,
  gen: number,
  w: number,
  h: number,
): Promise<void> {
  const dets = await detect(src);
  if (gen !== generation) return;
  // video: the tracker's majority class (smoothed over the track) replaces the per-frame class for display and counts
  if (kind !== "image") {
    const labels = tracker.update(dets);
    for (const d of dets) d.name = labels.get(d) ?? d.name;
  }
  if (facesAuto && !facesBox.checked && dets.some((d) => d.name === "person"))
    void setFaces(true); // loads beside the analysis
  if (facesOn) {
    await refresh(src, dets, paused());
    if (gen !== generation) return;
    emotions = annotate(dets);
  } else emotions = new Map();
  fitOverlay(w, h);
  draw(dets);
  current = new Map();
  for (const d of dets) current.set(d.name, (current.get(d.name) ?? 0) + 1);
  history.push(current);
  if (history.length > 30) history.shift();
  if (kind === "image") {
    tracker.reset();
    for (const [k, v] of current) tracker.totals.set(k, v);
  }
  scheduleOcr(); // only acts on a frame that stands still
}

const totals = (): Map<string, number> =>
  kind === "image" ? current : tracker.totals;

/** Average of the last ~30 analysed frames: calmer than a single frame. */
function smoothed(): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of history)
    for (const [k, v] of f) m.set(k, (m.get(k) ?? 0) + v / history.length);
  return m;
}

const EXPRESSIONS: Emotion[] = [
  "happy",
  "neutral",
  "surprised",
  "sad",
  "angry",
  "disgusted",
  "afraid",
  "contempt",
];

/** Expressions of the persons in the current frame; no readable face and an unclear one are both null (not recognised). */
function expressions(): [Emotion | null, number][] {
  const n = new Map<Emotion | null, number>();
  for (const e of emotions.values()) {
    const k = e === "uncertain" ? null : e;
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...EXPRESSIONS, null]
    .filter((k) => n.has(k))
    .map((k) => [k, n.get(k)!]);
}

const countRow = (
  name: string,
  total: number | "",
  now: number,
  sub = false,
): string =>
  `<li${sub ? ' class="sub"' : ""}><span class="n">${name}</span><span class="v">${total}</span><span class="v cur">${now}</span></li>`;

/**
 * Rows of one class. While expressions are estimated, "person" is broken down underneath (current frame only, so the
 * total column stays empty there); a single person with a single result fits into one row.
 */
function countRows(name: string, total: number, now: number): string {
  const parts = name === "person" ? expressions() : [];
  if (!parts.length) return countRow(label(name), total, now);
  const text = (e: Emotion | null): string => t(e ? `emo.${e}` : "emo.none");
  const withText = (e: Emotion | null): string =>
    t("counts.with", { n: label(name), e: text(e).toLocaleLowerCase() });
  if (total === 1 && now === 1 && parts.length === 1)
    return countRow(withText(parts[0][0]), total, now);
  return (
    countRow(t("counts.sum", { n: label(name) }), total, now) +
    parts
      .map(([e, c]) => countRow(e ? withText(e) : text(e), "", c, true))
      .join("")
  );
}

function render(force = false): void {
  const now = performance.now();
  if (!force && now - lastRender < 250) return;
  lastRender = now;
  const tot = totals(),
    keys = [...new Set([...tot.keys(), ...current.keys()])].sort(
      (a, b) => (tot.get(b) ?? 0) - (tot.get(a) ?? 0),
    );
  $("counts").innerHTML = keys.length
    ? keys
        .map((k) => countRows(k, tot.get(k) ?? 0, current.get(k) ?? 0))
        .join("")
    : `<li class="muted">${t("counts.none")}</li>`;
  const sm = smoothed();
  const matches = rank(sm);
  renderScene(matches);
  updateCompare(matches, sm);
  updateTreemap(tot, current);
}

function renderScene(matches: Match[]): void {
  const sc = $("scene");
  if (!matches.length) {
    sc.className = "scene muted";
    sc.textContent = t("sug.empty");
    return;
  }
  sc.className = "scene";
  const [best, ...rest] = matches;
  sc.innerHTML =
    `<div class="best">${t("sug.best", { n: t(`scene.${best.scene.id}`) })}</div><p>${t(`scene.${best.scene.id}.hint`)} · ${t("sug.match", { p: Math.round(best.score * 100) })}</p>` +
    rest
      .slice(0, 2)
      .map(
        (m) =>
          `<div class="alt"><span>${t("sug.also", { n: t(`scene.${m.scene.id}`) })}</span><span>${Math.round(m.score * 100)} %</span></div>`,
      )
      .join("");
}

function loop(): void {
  if (
    ready &&
    !inflight &&
    (kind === "video" || kind === "camera") &&
    !vid.paused &&
    !vid.ended &&
    vid.readyState >= 2
  )
    void process().then(() => render());
  if (kind === "video") {
    time.textContent = `${fmt(vid.currentTime)} / ${fmt(vid.duration || 0)}`;
    if (document.activeElement !== seek && vid.duration)
      seek.value = String((vid.currentTime / vid.duration) * 1000);
  }
  const state = vid.paused ? "play" : "pause",
    pl = t(`ctl.${state}`);
  if ($("play-text").textContent !== pl) {
    $("play-text").textContent = pl;
    setIcon($("play-icon"), state);
  }
  requestAnimationFrame(loop);
}

const reanalyse = (): void => {
  if (ready && kind !== "none" && paused())
    void process().then(() => render(true));
};

/* ---------- sources ---------- */
async function openImage(f: File): Promise<void> {
  await show("image");
  objectUrl = URL.createObjectURL(f);
  img.src = objectUrl;
  await img.decode();
  reanalyse();
  scheduleOcr(); // independent of the object detector (and of its loading)
}
async function openVideo(f: File): Promise<void> {
  await show("video");
  objectUrl = URL.createObjectURL(f);
  vid.src = objectUrl;
  vid.muted = true;
  await vid.play().catch(() => undefined);
}
/* the switch is always shown for a camera source; with one listed camera id it toggles front/back (facingMode) and falls back to the same camera */
const canSwitch = (): boolean => true;
let facing: "user" | "environment" = "user";
async function listCameras(): Promise<void> {
  cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  const active = (vid.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId;
  camIndex = Math.max(0, cameras.findIndex((d) => d.deviceId === active));
  if (kind === "camera") $("switch-cam").hidden = !canSwitch();
}
navigator.mediaDevices?.addEventListener("devicechange", () => void listCameras());
async function openCamera(deviceId?: string, retry = true, side?: "user" | "environment"): Promise<void> {
  const previous = cameras[camIndex]?.deviceId;
  // front/back toggle on a phone: many phones cannot open the second camera while the first one runs, so release it first.
  // A switch by device id (e.g. iPhone as Continuity Camera) keeps the running camera until the new one delivers.
  if (side && stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = undefined;
  }
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: 1280, height: 720 } // as before V5's OCR work: a device switch (iPhone as Continuity Camera) keeps the constraints it was built with
        : { ...(side ? { facingMode: { ideal: side } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 } }, // more pixels for small text (ocr.ts reads the full frame)
    });
    cameras = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === "videoinput",
    );
    const active = s.getVideoTracks()[0]?.getSettings().deviceId;
    camIndex = Math.max(
      0,
      cameras.findIndex((d) => d.deviceId === active),
    );
    await show("camera");
    stream = s;
    vid.srcObject = s;
    await vid.play();
    $("switch-cam").hidden = !canSwitch();
    setTimeout(() => void listCameras(), 1000); // some browsers complete the list only after the stream runs
  } catch (e) {
    console.warn("camera:", e);
    // switching failed: go back to the camera that was running, so the picture never stays black
    if (side && retry && kind === "camera") return openCamera(previous, false);
    setText(homeMsg, () => t("home.cameraFail"));
    if (kind === "camera") setText(status, () => t("status.camera"));
  }
}

$<HTMLInputElement>("file-media").onchange = (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.type.startsWith("image/")) void openImage(f);
  else if (f.type.startsWith("video/")) void openVideo(f);
};
$("cam").onclick = () => {
  setText(homeMsg, () => t("home.cameraWait"));
  void openCamera();
};
$("switch-cam").onclick = async () => {
  await listCameras().catch(() => undefined); // the list may be stale (iPhone nearby only now)
  console.info("cameras:", cameras.map((d) => d.label || d.deviceId));
  if (cameras.length > 1) void openCamera(cameras[(camIndex + 1) % cameras.length].deviceId);
  else if (navigator.maxTouchPoints > 0) {
    // one camera id on a phone: front/back toggle. On a computer there is nothing to toggle: never stop the running camera for it
    facing = facing === "user" ? "environment" : "user";
    void openCamera(undefined, true, facing);
  }
};
$("back-home").onclick = backHome;

/* ---------- controls ---------- */
const togglePlay = (): void => {
  if (kind === "video" || kind === "camera")
    void (vid.paused ? vid.play() : vid.pause());
};
const seekBy = (d: number): void => {
  vid.currentTime = Math.min(
    vid.duration || 0,
    Math.max(0, vid.currentTime + d),
  );
  tracker.reset(false);
};
playBtn.onclick = togglePlay;
$("back").onclick = () => seekBy(-10);
$("fwd").onclick = () => seekBy(10);
$("reset").onclick = () => {
  vid.currentTime = 0;
  resetCounts();
  void vid.play();
};
seek.oninput = () => {
  if (vid.duration) {
    vid.currentTime = (+seek.value / 1000) * vid.duration;
    tracker.reset(false);
  }
};

// Space toggles playback anywhere (also while a popup is open), except on checkboxes.
const spaceTarget = (e: KeyboardEvent): boolean =>
  e.code === "Space" &&
  !(e.target instanceof HTMLInputElement && e.target.type === "checkbox");
document.addEventListener("keydown", (e) => {
  if (spaceTarget(e)) {
    e.preventDefault();
    if (!e.repeat) togglePlay();
  }
});
document.addEventListener("keyup", (e) => {
  if (spaceTarget(e)) e.preventDefault();
});
vid.addEventListener("seeked", () => {
  if (vid.paused) reanalyse();
});
vid.addEventListener("pause", () => {
  if (kind === "video") render(true);
  if ((kind === "video" || kind === "camera") && vid.readyState >= 2) {
    scheduleOcr();
  }
});
vid.addEventListener("play", () => {
  if (kind === "video" || kind === "camera") endFrame();
});
ocrBox.onchange = () => {
  ocrOn = ocrBox.checked;
  ocrToken++; // whatever runs now is stale
  ocrKey = "";
  if (!ocrOn) return scan("off");
  ocrFailed = false;
  scan("idle");
  scheduleOcr();
};

/* ---------- settings ---------- */
$<HTMLInputElement>("thr").oninput = (e) => {
  threshold = +(e.target as HTMLInputElement).value / 100;
  $("thr-val").textContent = `${Math.round(threshold * 100)} %`;
  void setThreshold(threshold).then(reanalyse);
};
/** Replaces a face-model message in the header once it no longer applies. */
function clearFaceStatus(): void {
  if (faceStatus)
    setText(status, () => t(ready ? "status.readyShort" : "status.loading"));
  faceStatus = false;
}

/** A newer call (manual switch, new source) wins over a model load that is still running. */
async function setFaces(on: boolean): Promise<void> {
  const request = ++faceRequest;
  facesBox.checked = on;
  if (!on) {
    facesOn = false;
    emotions = new Map();
    clearFaceStatus();
    reanalyse();
    render(true);
    return;
  }
  faceStatus = true;
  setText(status, () => t("status.faceLoading"));
  try {
    await loadFaces();
    if (request !== faceRequest) return;
    facesOn = true;
    clearFaceStatus();
    reanalyse();
    render(true);
  } catch (err) {
    if (request !== faceRequest) return;
    facesBox.checked = false;
    facesAuto = false; // no retry on every frame
    setText(status, () => t("status.faceFailed", { e: String(err) }));
  }
}

function resetFaces(): void {
  faceRequest++;
  facesAuto = true;
  facesOn = false;
  facesBox.checked = false;
  clearFaceStatus();
}

facesBox.onchange = () => {
  facesAuto = false;
  void setFaces(facesBox.checked);
};
$("open-tm").onclick = () => {
  closeCompare();
  openTreemap();
};
$("open-cmp").onclick = () => openCompare();
initTreemap();
initCompare();

let detectorLoading: Promise<void> | undefined;
/** Lazy (eval/04-runtime.md): the detector loads when a source is chosen, or earlier when pointer or focus reaches the choices. */
function ensureDetector(): void {
  if (detectorLoading) return;
  setText(status, () => t("status.loading"));
  detectorLoading = loadDetector(threshold)
    .then((d) => {
      ready = true;
      setText(status, () => t("status.ready", { d }));
      reanalyse();
    })
    .catch((e) => {
      detectorLoading = undefined;
      setText(status, () => t("status.failed", { e: String(e) }));
    });
}
for (const ev of ["pointerover", "focusin", "touchstart"])
  $("home")
    .querySelector(".choices")!
    .addEventListener(ev, ensureDetector, { once: true, passive: true });
setText(homeMsg, () => t("home.privacy"));
render(true);
requestAnimationFrame(loop);

/* ---------- language ---------- */
onLang(() => {
  for (const [e, f] of dynamic) e.textContent = f();
  render(true);
});
$("lang-ko").onclick = () => setLang("ko");
$("lang-en").onclick = () => setLang("en");

/* ---------- scroll-scrubbed animations on the home page ---------- */
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** 0 when the element's top edge is at `from` (share of the viewport height, from the top), 1 when it has reached `to`. */
function scrollProgress(el: Element, from: number, to: number): number {
  const top = el.getBoundingClientRect().top / innerHeight;
  return clamp01((from - top) / (from - to));
}

/** Typewriter driven by progress 0..1. The full text is laid out from the start (hidden part), so nothing jumps. */
function makeTypewriter(el: HTMLElement): (p: number) => void {
  let text = "",
    shown: Text,
    rest: HTMLElement,
    n = -1;
  const init = (): void => {
    text = el.textContent ?? "";
    n = -1;
    shown = document.createTextNode("");
    rest = document.createElement("span");
    rest.style.visibility = "hidden";
    el.replaceChildren(shown, rest);
  };
  return (p) => {
    if (!rest || !rest.isConnected) init(); // first call, or a language switch replaced the text
    const k = Math.round(p * text.length);
    if (k === n) return;
    n = k;
    shown.data = text.slice(0, k);
    rest.textContent = text.slice(k);
  };
}

const bigText = document.querySelector<HTMLElement>(".big-text");
const type = bigText ? makeTypewriter(bigText) : undefined;
const steps = [...document.querySelectorAll<HTMLElement>(".steps article")];
const fines = [...document.querySelectorAll<HTMLElement>(".fine")];
/** Desktop: offset between neighbouring articles, in units of one article's own fade duration. The last article ends exactly at raw = 1. */
const STAGGER = 0.3;
const row = matchMedia("(min-width: 1024px)"); // the four articles share one row: they follow each other slightly

function scrubHome(): void {
  if ($("home").hidden || reduced) return;
  if (bigText && type) type(scrollProgress(bigText, 0.85, 0.4));
  steps.forEach((a, i) => {
    const raw = scrollProgress(a, 0.8, 0.5);
    const p = row.matches
      ? clamp01(raw * (1 + (steps.length - 1) * STAGGER) - i * STAGGER)
      : raw;
    a.style.opacity = String(p);
    a.style.transform = `translateY(calc((1 - ${p}) * var(--s-4)))`;
  });
  // fine print: invisible until the page is scrolled (almost) to the very bottom, then fades in from below
  const left = document.documentElement.scrollHeight - innerHeight - scrollY;
  const pf = clamp01(1 - left / (0.025 * innerHeight));
  for (const f of fines) {
    f.style.opacity = String(pf);
    f.style.transform = `translateY(calc((1 - ${pf}) * var(--s-4)))`;
  }
}
let scrubQueued = false;
const queueScrub = (): void => {
  if (!scrubQueued) {
    scrubQueued = true;
    requestAnimationFrame(() => {
      scrubQueued = false;
      scrubHome();
    });
  }
};
addEventListener("scroll", queueScrub, { passive: true });
addEventListener("resize", queueScrub);
queueScrub();

/* ---------- random hover colour for button borders and backgrounds ---------- */
const PALETTE = ["--pink", "--violet", "--blue", "--cyan", "--green"];
let lastHover = -1;
function randomBorder(e: PointerEvent): void {
  const b = (e.target as Element).closest<HTMLElement>(".btn, .seg button, .close");
  if (!b) return;
  // pointerover also fires when the pointer moves between the button's own children (icon, label): only react to entering the button
  if (e.type === "pointerover" && b.contains(e.relatedTarget as Node | null)) return;
  // a mouse already picked a colour when it entered; only touch (no hover) picks on press
  if (e.type === "pointerdown" && e.pointerType === "mouse") return;
  let i = Math.floor(Math.random() * PALETTE.length);
  if (i === lastHover) i = (i + 1 + Math.floor(Math.random() * (PALETTE.length - 1))) % PALETTE.length; // always a different colour than the last one
  lastHover = i;
  b.style.setProperty("--hover-c", `var(${PALETTE[i]})`);
}
document.addEventListener("pointerover", randomBorder);
document.addEventListener("pointerdown", randomBorder);
