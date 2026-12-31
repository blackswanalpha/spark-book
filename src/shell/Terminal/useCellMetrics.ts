/* ============================================================
   sparkBook · src/shell/Terminal/useCellMetrics.ts

   Measures one monospace cell so the grid can convert pixels to
   rows/cols. Measuring beats hard-coding: the user's font stack,
   the OS's font rendering and the app's zoom all move these
   numbers, and a wrong cell size shows up as a shell that thinks
   the window is a different width than it looks.
   ============================================================ */
import { useSyncExternalStore } from "react";

export interface CellMetrics {
  width: number;
  height: number;
}

const FALLBACK: CellMetrics = { width: 8, height: 17 };

/**
 * Measure the advance width and line height of `fontFamily` at
 * `fontSize`/`lineHeight`, using a detached probe element.
 *
 * The probe measures 100 characters and divides, so sub-pixel advance
 * widths (common with variable fonts) do not accumulate error across a
 * wide row.
 */
export function measureCell(
  fontFamily: string,
  fontSize: number,
  lineHeight: number,
  host?: Document,
): CellMetrics {
  const doc = host ?? document;
  if (!doc?.body) return FALLBACK;

  const probe = doc.createElement("div");
  probe.style.cssText = [
    "position:absolute",
    "visibility:hidden",
    "pointer-events:none",
    "top:-9999px",
    "left:-9999px",
    "white-space:pre",
    `font-family:${fontFamily}`,
    `font-size:${fontSize}px`,
    `line-height:${lineHeight}`,
    "font-variant-ligatures:none",
    "font-kerning:none",
  ].join(";");
  probe.textContent = "0".repeat(100);

  doc.body.appendChild(probe);
  const rect = probe.getBoundingClientRect();
  doc.body.removeChild(probe);

  const width = rect.width / 100;
  const height = rect.height;
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return FALLBACK;
  }
  return { width, height };
}

/* ---------- One measurement for every terminal ----------
   Reading a size makes the page lay out all that changed since the last
   read. Eight terminals that each measured for themselves did that eight
   times for every step of the font slider, and the window stood still. */

let cells = new Map<string, CellMetrics>();
/** What was measured before the last change to the window or its fonts. */
let before = new Map<string, CellMetrics>();
const views = new Set<() => void>();

function cellOf(fontFamily: string, fontSize: number, lineHeight: number): CellMetrics {
  const key = `${fontSize}/${lineHeight}/${fontFamily}`;
  const known = cells.get(key);
  if (known) return known;
  const now = measureCell(fontFamily, fontSize, lineHeight);
  const was = before.get(key);
  // The same object for the same size, so a view has nothing to redraw.
  const same = was && Math.abs(was.width - now.width) < 0.01 && Math.abs(was.height - now.height) < 0.01;
  const cell = same ? was : now;
  cells.set(key, cell);
  return cell;
}

function measureAgain() {
  before = cells;
  cells = new Map();
  views.forEach((look) => look());
}

function watch(look: () => void): () => void {
  // document.fonts is absent in older webviews and in jsdom.
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (views.size === 0) {
    window.addEventListener("resize", measureAgain);
    fonts?.addEventListener?.("loadingdone", measureAgain);
    fonts?.ready?.then(measureAgain).catch(() => {});
  }
  views.add(look);
  return () => {
    views.delete(look);
    if (views.size > 0) return;
    window.removeEventListener("resize", measureAgain);
    fonts?.removeEventListener?.("loadingdone", measureAgain);
  };
}

/**
 * Cell metrics that re-measure once webfonts finish loading — the first
 * measurement usually lands on the fallback font, which is a different
 * width and would leave the grid mis-sized until the next resize.
 */
export function useCellMetrics(fontFamily: string, fontSize: number, lineHeight: number): CellMetrics {
  return useSyncExternalStore(watch, () => cellOf(fontFamily, fontSize, lineHeight));
}
