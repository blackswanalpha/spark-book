/* ============================================================
   sparkBook · src/editor/SvgEditor/drawing.ts
   A file put on screen as the browser would show it.

   The whole file is drawn, stylesheet and all, in a frame of its own.
   Its rules cannot reach the app, a class or a group colours what it
   does everywhere else, and where a shape sits and how large it is are
   the browser's answers, not ours.
   ============================================================ */
import { SVG_NS, drawableCopy } from "./drawable";
import { viewBoxOf, type SvgDoc, type SvgNode } from "./model";

/* A page from `srcdoc`, because the policy has to be there before the
   first node is. The empty page a frame starts with is no substitute:
   WebKitGTK applies the zoom of the app to it twice. */
export const FRAME_PAGE = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>
html, body { margin: 0; height: 100%; overflow: hidden; }
body > svg { display: block; width: 100% !important; height: 100% !important; }
svg, svg * { pointer-events: visiblePainted !important; animation: none !important; transition: none !important; }
</style>`;

export interface Drawing {
  page: Document;
  /** What is drawn for each node of the file, by its key. */
  elements: Map<string, SVGElement>;
  keys: WeakMap<Element, string>;
}

export function draw(page: Document, doc: SvgDoc): Drawing {
  const copies = new Map<Element, SVGElement>();
  // An <svg> from some other vocabulary draws nothing, here as in a browser.
  const root = drawableCopy(doc.element, page, copies) ?? page.createElementNS(SVG_NS, "svg");
  const { x, y, w, h } = viewBoxOf(doc.attrs);
  root.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
  page.body.replaceChildren(root);

  const drawing: Drawing = { page, elements: new Map(), keys: new WeakMap() };
  const note = (nodes: SvgNode[]) => {
    for (const node of nodes) {
      const copy = copies.get(node.element);
      if (copy) {
        drawing.elements.set(node.key, copy);
        drawing.keys.set(copy, node.key);
      }
      note(node.children);
    }
  };
  note(doc.nodes);
  return drawing;
}

/** The node drawn at a point of the frame. */
export function keyAt(drawing: Drawing, x: number, y: number): string | null {
  for (let el = drawing.page.elementFromPoint(x, y); el; el = el.parentElement) {
    const key = drawing.keys.get(el);
    if (key !== undefined) return key;
  }
  return null;
}

/** Put `attrs` on what is drawn for `node`, ahead of the file. */
export function preview(drawing: Drawing, node: SvgNode, attrs: Record<string, string>): void {
  const el = drawing.elements.get(node.key);
  for (const [name, value] of Object.entries(attrs)) el?.setAttribute(name, value);
}

/** Take back a preview of the attributes `names`. */
export function unpreview(drawing: Drawing, node: SvgNode, names: string[]): void {
  const el = drawing.elements.get(node.key);
  for (const name of names) {
    if (name in node.attrs) el?.setAttribute(name, node.attrs[name]);
    else el?.removeAttribute(name);
  }
}

/** True for shapes, groups, images and text. Not for a gradient or a title. */
export function isShape(el: SVGElement | undefined): el is SVGGraphicsElement {
  return el !== undefined && "getBBox" in el && el.localName !== "defs";
}

/** A gap between a shape and its selection frame, in pixels. */
const GAP = 3;

/** The corners of the box around `el`, turned the way it is, as the
    `points` of a polygon over the frame. Null when it takes no room. */
export function outlineOf(el: SVGElement | undefined): string | null {
  if (!isShape(el)) return null;
  const { x, y, width, height } = el.getBBox();
  const m = el.getScreenCTM();
  if (!m || (!width && !height)) return null;
  const gx = GAP / (Math.hypot(m.a, m.b) || 1), gy = GAP / (Math.hypot(m.c, m.d) || 1);
  const [l, t, r, b] = [x - gx, y - gy, x + width + gx, y + height + gy];
  return [[l, t], [r, t], [r, b], [l, b]]
    .map(([px, py]) => `${m.a * px + m.c * py + m.e},${m.b * px + m.d * py + m.f}`)
    .join(" ");
}

/** A move by (dx, dy) pixels in the units `node`'s parent places it in,
    or null in a parent that is squashed flat. Rounded to what a pixel can
    tell apart, so that a drag leaves short numbers in the file. */
export function inParentUnits(drawing: Drawing, node: SvgNode, dx: number, dy: number): [number, number] | null {
  const parent = drawing.elements.get(node.key)?.parentNode as SVGGraphicsElement | null | undefined;
  const m = parent?.getScreenCTM();
  const area = m ? Math.abs(m.a * m.d - m.b * m.c) : 0;
  if (!m || !area) return null;
  const det = m.a * m.d - m.b * m.c;
  const places = Math.max(0, -Math.floor(Math.log10(1 / Math.sqrt(area))));
  const round = (v: number) => Math.round(v * 10 ** places) / 10 ** places;
  return [round((m.d * dx - m.c * dy) / det), round((m.a * dy - m.b * dx) / det)];
}

/** How `name` ends up after everything in the file has had its say.
    Colours come back as #rrggbb. */
export function computedPaint(el: SVGElement | undefined, name: string): string {
  const value = el?.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(name) ?? "";
  const rgb = /^rgba?\((\d+), (\d+), (\d+)/.exec(value);
  if (rgb) return `#${rgb.slice(1).map((n) => (+n).toString(16).padStart(2, "0")).join("")}`;
  return value.replace(/^([\d.]+)px$/, "$1");
}
