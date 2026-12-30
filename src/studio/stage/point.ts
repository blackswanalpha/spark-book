/* ============================================================
   sparkBook · src/studio/stage/point.ts
   From a place on the screen to a place in what is shown there.
   ============================================================ */
import type { OpenDoc } from "@store/documents";
import { recall } from "@editor/MediaPlayer/session";
import { sayArea, stamp, useMarks, type Area, type Mark } from "../marks";
import { stageMode } from "../kinds";
import { useTakes } from "../takes";

/** What can be pointed at, as the surfaces name it. */
const TARGETS = ".stage video, .stage .img-view__img, .stage .pdfv__page canvas, .stage .svgv img";
export type Target = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export function targetAt(x: number, y: number): Target | null {
  return (document.elementsFromPoint(x, y).find((el) => el.matches(TARGETS)) as Target | undefined) ?? null;
}

/** Width and height in its own pixels. */
export function sizeOf(el: Target): { w: number; h: number } {
  if (el instanceof HTMLVideoElement) return { w: el.videoWidth, h: el.videoHeight };
  if (el instanceof HTMLImageElement) return { w: el.naturalWidth, h: el.naturalHeight };
  return { w: el.width, h: el.height };
}

/** How much larger the picture is drawn than it is, where it leaves bars in
    its box or is cut to fill it. Null where it is its box. */
function scaleIn(el: Target, box: { width: number; height: number }): number | null {
  if (el instanceof HTMLCanvasElement) return null;
  const { w, h } = sizeOf(el);
  const fit = getComputedStyle(el).objectFit;
  if (!w || !h || (el instanceof HTMLImageElement && fit !== "contain")) return null;
  return (fit === "cover" ? Math.max : Math.min)(box.width / w, box.height / h);
}

/** The place in shares of its width and height, which may lie outside. */
export function shareAt(el: Target, x: number, y: number): { x: number; y: number } {
  const box = el.getBoundingClientRect();
  const dx = x - (box.left + box.width / 2);
  const dy = y - (box.top + box.height / 2);
  const k = scaleIn(el, box);
  if (k) {
    const { w, h } = sizeOf(el);
    return { x: dx / (w * k) + 0.5, y: dy / (h * k) + 0.5 };
  }
  // Turned, flipped and zoomed about its middle.
  const t = getComputedStyle(el).transform;
  const m = t && t !== "none" ? new DOMMatrix(t) : new DOMMatrix();
  m.e = m.f = 0;
  const p = m.inverse().transformPoint({ x: dx, y: dy });
  return { x: p.x / el.offsetWidth + 0.5, y: p.y / el.offsetHeight + 0.5 };
}

/** Where the picture itself is on the screen, without bars. */
export function pictureOf(el: Target): { left: number; top: number; right: number; bottom: number } {
  const box = el.getBoundingClientRect();
  const k = scaleIn(el, box);
  if (!k) return box;
  const { w, h } = sizeOf(el);
  const [x, y] = [Math.max(0, (box.width - w * k) / 2), Math.max(0, (box.height - h * k) / 2)];
  return { left: box.left + x, top: box.top + y, right: box.left + box.width - x, bottom: box.top + box.height - y };
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
export function areaOf(a: { x: number; y: number }, b: { x: number; y: number }): Area {
  const [x1, x2] = [clamp(a.x), clamp(b.x)].sort((p, q) => p - q);
  const [y1, y2] = [clamp(a.y), clamp(b.y)].sort((p, q) => p - q);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

const percent = (v: number) => `${Math.round(v * 100)}%`;

/** The mark for an area, or for a click where there is none. */
export function markOf(path: string, el: Target, at: { x: number; y: number }, area: Area | null): Omit<Mark, "id"> {
  const { w, h } = sizeOf(el);
  if (el instanceof HTMLCanvasElement) {
    const page = el.closest<HTMLElement>("[data-page]")?.dataset.page ?? "1";
    if (!area) return { path, label: `page ${page}`, say: `page ${page}` };
    return {
      path, label: `page ${page}, area`,
      say: `page ${page}, the area from ${percent(area.x)} to ${percent(area.x + area.w)} across and ${percent(area.y)} to ${percent(area.y + area.h)} down`,
    };
  }
  if (el instanceof HTMLVideoElement) {
    const t = stamp(el.currentTime);
    return area ? { path, label: `${t}, area`, say: `at ${t}, ${sayArea(area, w, h)}` } : { path, label: t, say: `at ${t}` };
  }
  if (area) return { path, label: `${Math.round(area.w * w)} × ${Math.round(area.h * h)} area`, say: sayArea(area, w, h) };
  const [px, py] = [Math.round(clamp(at.x) * w), Math.round(clamp(at.y) * h)];
  return { path, label: `${px}, ${py}`, say: `around ${px}, ${py} px (the picture is ${w} x ${h})` };
}

/** From In to Out, as set in the player. */
export function rangeOf(doc: OpenDoc): Omit<Mark, "id"> | null {
  const range = recall(doc.id).range;
  if (!doc.path || !range || (range.in === null && range.out === null)) return null;
  const from = stamp(range.in ?? 0);
  const to = range.out === null ? "the end" : stamp(range.out);
  return { path: doc.path, label: `${from} to ${to}`, say: `from ${from} to ${to}`, part: true };
}

const MAX_QUOTE = 400;
function quoted(doc: OpenDoc): Omit<Mark, "id"> | null {
  const sel = window.getSelection();
  const text = sel?.toString().replace(/\s+/g, " ").trim();
  if (!doc.path || !text || !sel?.anchorNode?.parentElement?.closest(".stage")) return null;
  const cut = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE).trimEnd()}…` : text;
  return { path: doc.path, label: `“${cut.length > 28 ? `${cut.slice(0, 27).trimEnd()}…` : cut}”`, say: `the text "${cut}"` };
}

/** How one points in what is on the stage. Null where one cannot. */
export function wayToPoint(doc: OpenDoc): "layer" | "part" | "sound" | "text" | null {
  if (!doc.path) return null;
  switch (stageMode(doc)) {
    case "video": case "svg": case "pdf": return "layer";
    // Artwork in PostScript is not drawn.
    case "image": return doc.binary ? "layer" : null;
    case "model": return "part";
    case "audio": return "sound";
    // Its page is in a frame that keeps to itself.
    case "html": case "animation": return null;
    // Other office files only say what they are.
    case "docx": return /\.docx$/i.test(doc.path) ? "text" : null;
    default: return "text";
  }
}

const tell = (title: string, body: string) => window.dispatchEvent(new CustomEvent("spark:toast:info", { detail: { title, body } }));

/** The Point button. Selected text is what is meant, wherever there is some. */
export function startPointing(doc: OpenDoc): void {
  const { add, pointing, setPointing } = useMarks.getState();
  if (pointing) { setPointing(false); return; }
  const text = quoted(doc);
  if (text) { add(text); return; }
  // One points at the file as it is now.
  if (useTakes.getState().comparing) useTakes.getState().close();
  const way = wayToPoint(doc);
  if (way === "text") { tell("Select some text first", "Then press Point, and it goes with your next message."); return; }
  if (way === "sound") {
    const sound = document.querySelector<HTMLAudioElement>(".stage > :not([hidden]) audio");
    const at = stamp(sound?.currentTime ?? 0);
    add(rangeOf(doc) ?? { path: doc.path!, label: at, say: `at ${at}` });
    return;
  }
  if (way) setPointing(true);
}
