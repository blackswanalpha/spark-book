/* ============================================================
   sparkBook · src/editor/SvgEditor/drawable.ts
   A copy of a file's markup to put on the canvas.

   The canvas is a sandboxed frame that runs no script and fetches
   nothing, and the copy leaves such markup out as well. It is built
   node by node instead of from text: the HTML parser gives some tags
   inside an <svg> a second life as HTML elements, so cleaning a string
   would not be enough. The file's text is never touched.
   ============================================================ */
export const SVG_NS = "http://www.w3.org/2000/svg";

/** Elements that carry script, or HTML that could, and those that move
    shapes: what is edited has to stay where its attributes put it. */
const DROPPED: ReadonlySet<string> = new Set([
  "script", "foreignobject", "animate", "animatetransform", "animatemotion", "set",
]);

/** Browsers skip spaces and control characters when they read a scheme. */
// eslint-disable-next-line no-control-regex
const isScriptUrl = (value: string) => /^javascript:/i.test(value.replace(/[\u0000-\u0020]+/g, ""));

function isSafe(el: Element, attr: Attr): boolean {
  const name = attr.localName.toLowerCase();
  if (name.startsWith("on")) return false;
  // A followed link would replace the drawing with the page it leads to.
  if (name === "href") return el.localName !== "a" && !isScriptUrl(attr.value);
  return true;
}

/** `el` rebuilt as inert SVG in `page`, or null when none of it may be
    drawn. `copies` collects the copy of every element that was. */
export function drawableCopy(el: Element, page: Document, copies: Map<Element, SVGElement>): SVGElement | null {
  // A file that forgot its xmlns still opens, with elements in no namespace.
  const foreign = el.namespaceURI !== null && el.namespaceURI !== SVG_NS;
  if (foreign || DROPPED.has(el.localName.toLowerCase())) return null;
  const copy = page.createElementNS(SVG_NS, el.localName) as SVGElement;
  copies.set(el, copy);
  for (const a of Array.from(el.attributes)) {
    if (isSafe(el, a)) copy.setAttributeNS(a.namespaceURI, a.name, a.value);
  }
  for (const child of Array.from(el.childNodes)) {
    if (child instanceof Element) {
      const inner = drawableCopy(child, page, copies);
      if (inner) copy.append(inner);
    } else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      copy.append(child.nodeValue ?? "");
    }
  }
  return copy;
}
