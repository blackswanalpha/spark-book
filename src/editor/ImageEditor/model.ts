/* ============================================================
   sparkBook · src/editor/ImageEditor/model.ts
   Layer model, compositing, pixel operations and history for the
   raster editor.

   The document is a stack of same-size offscreen canvases. Every
   tool writes into exactly one layer's 2D context; compositing is
   a separate pass, so a mistake in a tool can never corrupt a
   layer the user was not painting on.

   A document is never changed. An edit makes a new one, with a new
   canvas for the layer it draws on (`paintOn`) and the old canvases
   for the rest. So a step of the history is simply the document as it
   was, which costs nothing to take and nothing to go back to. Encoding
   it instead held up the first pixel of a stroke by seconds.
   ============================================================ */

export type BlendMode =
  | "normal" | "multiply" | "screen" | "overlay"
  | "darken" | "lighten" | "color-dodge" | "color-burn"
  | "hard-light" | "soft-light" | "difference" | "exclusion"
  | "hue" | "saturation" | "color" | "luminosity";

export const BLEND_MODES: BlendMode[] = [
  "normal", "multiply", "screen", "overlay",
  "darken", "lighten", "color-dodge", "color-burn",
  "hard-light", "soft-light", "difference", "exclusion",
  "hue", "saturation", "color", "luminosity",
];

export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1 */
  opacity: number;
  blend: BlendMode;
  canvas: HTMLCanvasElement;
}

export interface ImageDoc {
  width: number;
  height: number;
  /** Bottom-most first, matching canvas paint order. */
  layers: Layer[];
}

export interface Rect { x: number; y: number; w: number; h: number }

/** Adjustment values in the units of the CSS filter functions. */
export interface Adjustments {
  brightness: number;   // % — 100 is neutral
  contrast: number;     // %
  saturate: number;     // %
  hueRotate: number;    // deg
  blur: number;         // px
  grayscale: number;    // %
  sepia: number;        // %
  invert: number;       // %
}

export const NEUTRAL_ADJUSTMENTS: Adjustments = {
  brightness: 100, contrast: 100, saturate: 100, hueRotate: 0,
  blur: 0, grayscale: 0, sepia: 0, invert: 0,
};

export function isNeutral(a: Adjustments): boolean {
  return (
    a.brightness === 100 && a.contrast === 100 && a.saturate === 100 &&
    a.hueRotate === 0 && a.blur === 0 && a.grayscale === 0 &&
    a.sepia === 0 && a.invert === 0
  );
}

/* ------------------------------------------------------------------
   Layer construction
   ------------------------------------------------------------------ */

let layerSeq = 0;
function nextLayerId(): string {
  layerSeq += 1;
  return `layer-${Date.now().toString(36)}-${layerSeq}`;
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** 2D context with alpha, throwing rather than returning null — every
    call site would otherwise need the same unreachable guard. */
export function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) throw new Error("2D canvas context unavailable");
  return c;
}

export function createLayer(w: number, h: number, name: string): Layer {
  return {
    id: nextLayerId(),
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blend: "normal",
    canvas: makeCanvas(w, h),
  };
}

/** A layer holding a copy of `source`, sized to the document. */
export function layerFromImage(
  img: CanvasImageSource, w: number, h: number, name: string,
): Layer {
  const layer = createLayer(w, h, name);
  ctx2d(layer.canvas).drawImage(img, 0, 0, w, h);
  return layer;
}

export function cloneLayer(layer: Layer, name?: string): Layer {
  const copy = createLayer(layer.canvas.width, layer.canvas.height, name ?? `${layer.name} copy`);
  copy.opacity = layer.opacity;
  copy.blend = layer.blend;
  copy.visible = layer.visible;
  ctx2d(copy.canvas).drawImage(layer.canvas, 0, 0);
  return copy;
}

/* ------------------------------------------------------------------
   Compositing
   ------------------------------------------------------------------ */

/**
 * Paint every visible layer of `doc` onto `target`.
 * `standIn` shows a canvas in the place of one layer's own: what a stroke
 * or an adjustment is about to make of it, under and over the same layers.
 * With `only`, the rest of `target` is left as it is. With `scale`, it is
 * made that much smaller than the document.
 */
export function compose(
  doc: ImageDoc,
  target: HTMLCanvasElement,
  standIn?: { layerId: string; canvas: HTMLCanvasElement } | null,
  only?: Rect,
  scale = 1,
): void {
  const width = Math.round(doc.width * scale), height = Math.round(doc.height * scale);
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const c = ctx2d(target);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (only) clipTo(c, only);
  c.clearRect(0, 0, width, height);
  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    c.globalAlpha = layer.opacity;
    c.globalCompositeOperation = layer.blend === "normal" ? "source-over" : layer.blend;
    c.drawImage(layer.id === standIn?.layerId ? standIn.canvas : layer.canvas, 0, 0, width, height);
  }
  c.restore();
}

export function clipTo(c: CanvasRenderingContext2D, r: Rect): void {
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
}

/** A single canvas holding the flattened document. */
export function flatten(doc: ImageDoc): HTMLCanvasElement {
  const out = makeCanvas(doc.width, doc.height);
  compose(doc, out);
  return out;
}

/** `doc` with `paint` done to a copy of one layer's canvas. */
export function paintOn(
  doc: ImageDoc, layerId: string, paint: (c: CanvasRenderingContext2D) => void,
): ImageDoc {
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (l.id !== layerId) return l;
      const { canvas } = cloneLayer(l);
      paint(ctx2d(canvas));
      return { ...l, canvas };
    }),
  };
}

/* ------------------------------------------------------------------
   Document-level transforms
   ------------------------------------------------------------------ */

/** Resize the document and every layer, scaling their contents. */
export function resizeDoc(doc: ImageDoc, w: number, h: number, smooth = true): ImageDoc {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  const layers = doc.layers.map((layer) => {
    const next = makeCanvas(width, height);
    const c = ctx2d(next);
    c.imageSmoothingEnabled = smooth;
    c.imageSmoothingQuality = "high";
    c.drawImage(layer.canvas, 0, 0, width, height);
    return { ...layer, canvas: next };
  });
  return { width, height, layers };
}

/** Rotate the document by ±90°, swapping its axes. */
export function rotateDoc(doc: ImageDoc, dir: 1 | -1): ImageDoc {
  const width = doc.height;
  const height = doc.width;
  const layers = doc.layers.map((layer) => {
    const next = makeCanvas(width, height);
    const c = ctx2d(next);
    c.translate(width / 2, height / 2);
    c.rotate((dir * Math.PI) / 2);
    c.drawImage(layer.canvas, -doc.width / 2, -doc.height / 2);
    return { ...layer, canvas: next };
  });
  return { width, height, layers };
}

/** Mirror every layer across the given axis. */
export function flipDoc(doc: ImageDoc, axis: "x" | "y"): ImageDoc {
  const layers = doc.layers.map((layer) => {
    const next = makeCanvas(doc.width, doc.height);
    const c = ctx2d(next);
    if (axis === "x") { c.translate(doc.width, 0); c.scale(-1, 1); }
    else { c.translate(0, doc.height); c.scale(1, -1); }
    c.drawImage(layer.canvas, 0, 0);
    return { ...layer, canvas: next };
  });
  return { ...doc, layers };
}

/** The whole pixels of `doc` that `rect` covers, whichever corner it was
    drawn from, or null when it covers none. */
export function pixelsIn(doc: ImageDoc, rect: Rect): Rect | null {
  const within = (v: number, most: number) => Math.max(0, Math.min(most, Math.round(v)));
  const x = within(Math.min(rect.x, rect.x + rect.w), doc.width);
  const y = within(Math.min(rect.y, rect.y + rect.h), doc.height);
  const w = within(Math.max(rect.x, rect.x + rect.w), doc.width) - x;
  const h = within(Math.max(rect.y, rect.y + rect.h), doc.height) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Crop every layer to the part of `rect` that is in the picture. */
export function cropDoc(doc: ImageDoc, rect: Rect): ImageDoc {
  const inside = pixelsIn(doc, rect);
  if (!inside) return doc;
  const { x, y, w, h } = inside;
  const layers = doc.layers.map((layer) => {
    const next = makeCanvas(w, h);
    ctx2d(next).drawImage(layer.canvas, x, y, w, h, 0, 0, w, h);
    return { ...layer, canvas: next };
  });
  return { width: w, height: h, layers };
}

/** Merge a layer into the one beneath it, to look as the two did. Null when
    there is nothing beneath. */
export function mergeDown(doc: ImageDoc, layerId: string): ImageDoc | null {
  const idx = doc.layers.findIndex((l) => l.id === layerId);
  if (idx <= 0) return null;
  const upper = doc.layers[idx];
  const lower = doc.layers[idx - 1];
  const canvas = makeCanvas(doc.width, doc.height);
  // Each with its own opacity in the pixels: set on the merged layer, that of
  // the lower one would thin out the upper one too. What is hidden adds nothing.
  compose({ ...doc, layers: [{ ...lower, blend: "normal" }, upper] }, canvas);
  const merged: Layer = { ...lower, canvas, opacity: 1, visible: lower.visible || upper.visible };
  const layers = doc.layers.slice();
  layers.splice(idx - 1, 2, merged);
  return { ...doc, layers };
}

/* ------------------------------------------------------------------
   Pixel operations
   ------------------------------------------------------------------ */

export interface RGBA { r: number; g: number; b: number; a: number }

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgb()/rgba()` into channels. */
export function parseColor(css: string): RGBA {
  const s = css.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    const expand = (h: string) => parseInt(h.length === 1 ? h + h : h, 16);
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: expand(hex[0]), g: expand(hex[1]), b: expand(hex[2]),
        a: hex.length === 4 ? expand(hex[3]) : 255,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255,
      };
    }
  }
  const m = s.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const parts = m[1].split(",").map((p) => parseFloat(p));
    return {
      r: parts[0] | 0, g: parts[1] | 0, b: parts[2] | 0,
      a: parts.length > 3 ? Math.round(parts[3] * 255) : 255,
    };
  }
  return { r: 0, g: 0, b: 0, a: 255 };
}

export function toHex({ r, g, b }: RGBA): string {
  const h = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Scanline flood fill starting at (sx, sy).
 * `tolerance` is 0–255 per-channel distance; 0 fills only exact matches.
 * Mutates `data` in place and reports whether anything changed.
 */
export function floodFill(
  data: ImageData, sx: number, sy: number, fill: RGBA, tolerance: number,
): boolean {
  const { width: w, height: h } = data;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return false;

  const px = new Uint32Array(data.data.buffer);
  const startIdx = y0 * w + x0;
  const start = px[startIdx];

  // Little-endian packing: 0xAABBGGRR. `>>> 0` keeps it unsigned — the
  // shift alone yields a negative number, which would never compare equal
  // to the unsigned value read out of the Uint32Array view.
  const target = (((fill.a << 24) | (fill.b << 16) | (fill.g << 8) | fill.r) >>> 0);
  if (start === target && tolerance === 0) return false;

  const sr = start & 0xff;
  const sg = (start >> 8) & 0xff;
  const sb = (start >> 16) & 0xff;
  const sa = (start >>> 24) & 0xff;

  const matches = (v: number): boolean => {
    if (v === start) return true;
    if (tolerance === 0) return false;
    return (
      Math.abs((v & 0xff) - sr) <= tolerance &&
      Math.abs(((v >> 8) & 0xff) - sg) <= tolerance &&
      Math.abs(((v >> 16) & 0xff) - sb) <= tolerance &&
      Math.abs(((v >>> 24) & 0xff) - sa) <= tolerance
    );
  };

  const seen = new Uint8Array(w * h);
  const stack: number[] = [startIdx];
  let changed = false;

  while (stack.length) {
    const idx = stack.pop() as number;
    if (seen[idx]) continue;
    const y = (idx / w) | 0;
    const rowStart = y * w;
    const rowEnd = rowStart + w - 1;

    // Walk left, then right, filling the whole run before queueing neighbours.
    let left = idx;
    while (left > rowStart && !seen[left - 1] && matches(px[left - 1])) left--;
    let right = idx;
    while (right < rowEnd && !seen[right + 1] && matches(px[right + 1])) right++;

    for (let i = left; i <= right; i++) {
      if (seen[i] || !matches(px[i])) continue;
      px[i] = target;
      seen[i] = 1;
      changed = true;
      if (y > 0) {
        const up = i - w;
        if (!seen[up] && matches(px[up])) stack.push(up);
      }
      if (y < h - 1) {
        const down = i + w;
        if (!seen[down] && matches(px[down])) stack.push(down);
      }
    }
  }
  return changed;
}

/** Read one pixel as CSS hex. Null outside the canvas, and where it is clear
    through: there is no colour there, though its channels say black. */
export function pickColor(canvas: HTMLCanvasElement, x: number, y: number): string | null {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return null;
  const d = ctx2d(canvas).getImageData(px, py, 1, 1).data;
  return d[3] === 0 ? null : toHex({ r: d[0], g: d[1], b: d[2], a: d[3] });
}

/* ------------------------------------------------------------------
   Adjustments. A canvas has a `filter` of its own in Chromium only. In
   WebKit, which this app runs in on Linux and macOS, setting it does
   nothing at all, so the CSS filter functions are worked out here.
   ------------------------------------------------------------------ */

/** What one function makes of a colour: three rows of r, g, b and a constant. */
type ColorMatrix = number[];

const scaled = (by: number, plus = 0): ColorMatrix => [by, 0, 0, plus, 0, by, 0, plus, 0, 0, by, plus];

function hueMatrix(degrees: number): ColorMatrix {
  const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283, 0,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0,
  ];
}

/** From the colour itself at 0 to all of `to` at 1. */
function towards(to: number[], amount: number): ColorMatrix {
  return to.map((v, i) => (i % 5 === 0 ? 1 : 0) * (1 - amount) + v * amount);
}

const LUMA = [0.213, 0.715, 0.072, 0];
const GREY = [...LUMA, ...LUMA, ...LUMA];
const SEPIA = [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0];

function recolor(px: Uint8ClampedArray, steps: ColorMatrix[]): void {
  if (steps.length === 0) return;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    let r = px[i], g = px[i + 1], b = px[i + 2];
    for (const m of steps) {
      const r1 = m[0] * r + m[1] * g + m[2] * b + m[3];
      const g1 = m[4] * r + m[5] * g + m[6] * b + m[7];
      const b1 = m[8] * r + m[9] * g + m[10] * b + m[11];
      // Every function ends in the range of a colour before the next begins.
      r = r1 < 0 ? 0 : r1 > 255 ? 255 : r1;
      g = g1 < 0 ? 0 : g1 > 255 ? 255 : g1;
      b = b1 < 0 ? 0 : b1 > 255 ? 255 : b1;
    }
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
  }
}

/** The widths of three averages in a row that come close to a blur of `sigma`. */
function boxWidths(sigma: number): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  const low = Math.floor(ideal) - (Math.floor(ideal) % 2 === 0 ? 1 : 0);
  const lows = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
  return [0, 1, 2].map((i) => (i < lows ? low : low + 2));
}

/** Blur `px` in place. Colours are weighed by how solid they are, or a clear
    pixel would darken its neighbours, and the pixels at an edge go on past
    it, or the edge of a photo would turn see-through. */
export function blurPixels(px: Uint8ClampedArray, w: number, h: number, sigma: number): void {
  const widths = boxWidths(sigma).filter((d) => d > 1);
  if (widths.length === 0) return;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    px[i] *= a; px[i + 1] *= a; px[i + 2] *= a;
  }
  // Every row, then every column. Both are run through as rows, turned over
  // in between: jumping from row to row for each pixel is many times slower.
  const across = new Uint8ClampedArray(px.length);
  smear(px, across, w, h, widths);
  smear(across, px, h, w, widths);
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    if (a === 0) continue;
    px[i] /= a; px[i + 1] /= a; px[i + 2] /= a;
  }
}

/** Blur each of the `h` rows of `src`, and write them to `dst` as columns. */
function smear(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, widths: number[]): void {
  const a = new Float32Array(w), b = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    for (let ch = 0; ch < 4; ch++) {
      const row = y * w * 4 + ch;
      for (let x = 0; x < w; x++) a[x] = src[row + x * 4];
      widths.forEach((d, i) => { if (i % 2) average(b, a, w, d); else average(a, b, w, d); });
      const out = widths.length % 2 ? b : a;
      for (let x = 0; x < w; x++) dst[(x * h + y) * 4 + ch] = out[x];
    }
  }
}

/** Each of `n` values made the average of the `d` around it. */
function average(from: Float32Array, to: Float32Array, n: number, d: number): void {
  const r = (d - 1) / 2, end = n - 1;
  let sum = from[0] * (r + 1);
  for (let i = 0; i < r; i++) sum += from[Math.min(i, end)];
  for (let i = 0; i < n; i++) {
    sum += from[Math.min(i + r, end)] - from[Math.max(i - r - 1, 0)];
    to[i] = sum / d;
  }
}

/** `px`, rows of `w` RGBA pixels, with the adjustments made to it, as CSS
    makes them. `blur` is in its pixels. */
export function adjustPixels(px: Uint8ClampedArray, w: number, h: number, a: Adjustments): void {
  recolor(px, [
    ...(a.brightness !== 100 ? [scaled(a.brightness / 100)] : []),
    ...(a.contrast !== 100 ? [scaled(a.contrast / 100, 127.5 - 1.275 * a.contrast)] : []),
    ...(a.saturate !== 100 ? [towards(GREY, 1 - a.saturate / 100)] : []),
    ...(a.hueRotate !== 0 ? [hueMatrix(a.hueRotate)] : []),
  ]);
  if (a.blur > 0) blurPixels(px, w, h, a.blur);
  recolor(px, [
    ...(a.grayscale > 0 ? [towards(GREY, a.grayscale / 100)] : []),
    ...(a.sepia > 0 ? [towards(SEPIA, a.sepia / 100)] : []),
    ...(a.invert > 0 ? [scaled(1 - a.invert / 50, 2.55 * a.invert)] : []),
  ]);
}

/** A copy of `source` with the adjustments made to it, `scale` times its size. */
export function adjusted(source: HTMLCanvasElement, a: Adjustments, scale = 1): HTMLCanvasElement {
  const out = makeCanvas(source.width * scale, source.height * scale);
  const c = ctx2d(out);
  c.drawImage(source, 0, 0, out.width, out.height);
  const data = c.getImageData(0, 0, out.width, out.height);
  adjustPixels(data.data, out.width, out.height, { ...a, blur: a.blur * scale });
  c.putImageData(data, 0, 0);
  return out;
}

/* ------------------------------------------------------------------
   History
   ------------------------------------------------------------------ */

/** A place in the history: the document as it was, and the layer in use. */
export interface Step { image: ImageDoc; activeId: string | null }

const HISTORY_LIMIT = 24;
/** What the canvases of a history may hold between them, in pixels of four
    bytes each. A webview refuses new canvases when all of them take up too much. */
const HISTORY_PIXELS = 100_000_000;

/** `past` with `step` added, less the oldest steps that do not fit. Steps
    share the canvases of the layers that did not change between them. */
export function remember(past: Step[], step: Step): Step[] {
  const steps = [...past, step].slice(-HISTORY_LIMIT);
  const seen = new Set<HTMLCanvasElement>();
  let room = HISTORY_PIXELS;
  let from = steps.length;
  while (from > 0) {
    for (const { canvas } of steps[from - 1].image.layers) {
      if (!seen.has(canvas)) room -= canvas.width * canvas.height;
      seen.add(canvas);
    }
    // One step back is always there, however large the picture.
    if (room < 0 && from < steps.length) break;
    from--;
  }
  return steps.slice(from);
}
