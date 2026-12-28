/* ============================================================
   sparkBook · src/editor/SvgEditor/drawable.ts
   A copy of a file's markup that is safe to put on the canvas.

   The canvas is part of the app's own page, and script there can call
   host commands. The copy is built node by node instead of from text:
   the HTML parser gives some tags inside an <svg> a second life as
   HTML elements, so cleaning a string would not be enough. The file's
   text is never touched.
   ============================================================ */
const SVG_NS = "http://www.w3.org/2000/svg";

/** Elements that carry script, or HTML that could. */
const DROPPED: ReadonlySet<string> = new Set(["script", "foreignobject"]);

/** Browsers skip spaces and control characters when they read a scheme. */
// eslint-disable-next-line no-control-regex
const isScriptUrl = (value: string) => /^javascript:/i.test(value.replace(/[\u0000-\u0020]+/g, ""));

function isSafe(el: Element, attr: Attr): boolean {
  const name = attr.localName.toLowerCase();
  if (name.startsWith("on")) return false;
  // A followed link would replace the app with the page it leads to.
  if (name === "href") return el.localName !== "a" && !isScriptUrl(attr.value);
  return true;
}

/** An animation can set an href that a check of attributes never sees. */
const animatesLink = (el: Element) => /^(.*:)?href$/i.test(el.getAttribute("attributeName")?.trim() ?? "");

/** `el` rebuilt as inert SVG, or null when none of it may be drawn. */
export function drawableCopy(el: Element): SVGElement | null {
  // A file that forgot its xmlns still opens, with elements in no namespace.
  const foreign = el.namespaceURI !== null && el.namespaceURI !== SVG_NS;
  if (foreign || DROPPED.has(el.localName.toLowerCase()) || animatesLink(el)) return null;
  const copy = document.createElementNS(SVG_NS, el.localName) as SVGElement;
  for (const a of Array.from(el.attributes)) {
    if (isSafe(el, a)) copy.setAttributeNS(a.namespaceURI, a.name, a.value);
  }
  for (const child of Array.from(el.childNodes)) {
    if (child instanceof Element) {
      const inner = drawableCopy(child);
      if (inner) copy.append(inner);
    } else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      copy.append(child.nodeValue ?? "");
    }
  }
  return copy;
}
