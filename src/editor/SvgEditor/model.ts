/* ============================================================
   sparkBook · src/editor/SvgEditor/model.ts
   The shapes of an SVG file, and edits to them.

   The file's text is the only state. `parseSvg` reads the subset the
   surface can edit (rect, circle, ellipse, line, path, text, g) and
   remembers where each element sits in the text. Every edit splices
   that text and returns the new one, so whatever is not modelled here
   (prolog, comments, titles, animations, loose text, the author's own
   spacing) is never read back out and cannot be lost.
   ============================================================ */
export type SvgShapeKind = "rect" | "circle" | "ellipse" | "line" | "path" | "text" | "g";

/** Where an element sits in the text. All offsets are absolute. */
interface Span {
  name: string;
  start: number;
  /** After the last attribute, or the tag name when there is none. */
  attrsEnd: number;
  /** After the start tag. */
  openEnd: number;
  /** Before the end tag. Equal to `openEnd` when self-closed. */
  closeStart: number;
  end: number;
  selfClosed: boolean;
  /** Each attribute's value, quotes included. */
  attrs: Map<string, { from: number; to: number }>;
}

export interface SvgNode {
  /** Its place among its parents' elements, such as "2" or "2.0". Ids
      are the author's: they can be missing or repeated. */
  key: string;
  kind: SvgShapeKind | "foreign";
  attrs: Record<string, string>;
  /** What a `text` says, or null when it holds more than characters. */
  text: string | null;
  children: SvgNode[];
  element: Element;
  at: Span;
}

export interface SvgDoc {
  attrs: Record<string, string>;
  nodes: SvgNode[];
  element: Element;
  /** The file has a stylesheet of its own. */
  styled: boolean;
  at: Span;
}

export type ParsedSvg =
  | { ok: true; doc: SvgDoc }
  /** `not-svg`: no <svg> root. `malformed`: one that does not parse. */
  | { ok: false; reason: "not-svg" | "malformed" };

/** What an empty file is edited as. Written only with the first shape. */
export const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">\n</svg>\n';

const KINDS: ReadonlySet<string> = new Set(["rect", "circle", "ellipse", "line", "path", "text", "g"]);

/* ------------------------------------------------------------------
   Reading
   ------------------------------------------------------------------ */

export function parseSvg(source: string): ParsedSvg {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  // Browsers report an error as an element. Chrome puts it inside the tree
  // it had built so far, which looks like a shorter but valid drawing.
  if (parsed.getElementsByTagName("parsererror").length > 0) {
    return { ok: false, reason: /<svg[\s/>]/.test(source) ? "malformed" : "not-svg" };
  }
  const root = parsed.documentElement;
  if (root?.tagName !== "svg") return { ok: false, reason: "not-svg" };

  // The parser knows the values, the scan knows the places, and both list
  // elements in document order. An entity that expands to markup would put
  // them out of step, and then no offset can be trusted.
  const elements = [root, ...Array.from(root.querySelectorAll("*"))];
  const spans = scan(source);
  if (elements.length !== spans.length || elements.some((el, i) => el.tagName !== spans[i].name)) {
    return { ok: false, reason: "malformed" };
  }
  const spanOf = new Map(elements.map((el, i) => [el, spans[i]]));

  const read = (el: Element, key: string): SvgNode => {
    const kind = KINDS.has(el.tagName) ? (el.tagName as SvgShapeKind) : "foreign";
    const plain = kind === "text" && Array.from(el.childNodes).every((c) => c.nodeType === Node.TEXT_NODE);
    return {
      key,
      kind,
      attrs: attrsOf(el),
      text: plain ? el.textContent ?? "" : null,
      children: kind === "g" ? Array.from(el.children).map((c, i) => read(c, `${key}.${i}`)) : [],
      element: el,
      at: spanOf.get(el)!,
    };
  };
  return {
    ok: true,
    doc: {
      attrs: attrsOf(root),
      nodes: Array.from(root.children).map((c, i) => read(c, String(i))),
      element: root,
      styled: elements.some((el) => el.localName === "style"),
      at: spans[0],
    },
  };
}

function attrsOf(el: Element): Record<string, string> {
  return Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value]));
}

const TAG_NAME = /[^\s/>]+/y;
const ATTRIBUTE = /\s*([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/y;

/** The span of every element in document order. `source` is well formed:
    the parser has already accepted it. */
function scan(source: string): Span[] {
  const spans: Span[] = [];
  const open: Span[] = [];
  const after = (mark: string, from: number) => source.indexOf(mark, from) + mark.length;
  let i = source.indexOf("<");
  while (i !== -1) {
    if (source.startsWith("<!--", i)) i = after("-->", i + 4);
    else if (source.startsWith("<![CDATA[", i)) i = after("]]>", i);
    else if (source.startsWith("<?", i)) i = after("?>", i);
    else if (source.startsWith("<!", i)) i = afterDoctype(source, i);
    else if (source.startsWith("</", i)) {
      const span = open.pop()!;
      span.closeStart = i;
      span.end = i = after(">", i);
    } else {
      const span = readStartTag(source, i);
      spans.push(span);
      if (!span.selfClosed) open.push(span);
      i = span.openEnd;
    }
    i = source.indexOf("<", i);
  }
  return spans;
}

function readStartTag(source: string, start: number): Span {
  TAG_NAME.lastIndex = start + 1;
  const name = TAG_NAME.exec(source)![0];
  let attrsEnd = TAG_NAME.lastIndex;
  const attrs: Span["attrs"] = new Map();
  ATTRIBUTE.lastIndex = attrsEnd;
  for (let m = ATTRIBUTE.exec(source); m; m = ATTRIBUTE.exec(source)) {
    attrsEnd = ATTRIBUTE.lastIndex;
    attrs.set(m[1], { from: attrsEnd - m[2].length, to: attrsEnd });
  }
  const openEnd = source.indexOf(">", attrsEnd) + 1;
  return {
    name, start, attrsEnd, openEnd, closeStart: openEnd, end: openEnd,
    selfClosed: source[openEnd - 2] === "/", attrs,
  };
}

/** Past `<!DOCTYPE …>`, whose bracketed part may hold quotes, comments
    and declarations of its own. */
function afterDoctype(source: string, from: number): number {
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (source.startsWith("<!--", i)) i = source.indexOf("-->", i + 4) + 2;
    else if (c === '"' || c === "'") i = source.indexOf(c, i + 1);
    else if (c === "[") depth++;
    else if (c === "]") depth--;
    else if (c === ">" && depth === 0) return i + 1;
  }
  return source.length;
}

export function findNode(nodes: SvgNode[], key: string): SvgNode | null {
  for (const n of nodes) {
    if (n.key === key) return n;
    if (key.startsWith(`${n.key}.`)) return findNode(n.children, key);
  }
  return null;
}

/** The nodes `key` is one of. */
export function siblingsOf(doc: SvgDoc, key: string): SvgNode[] {
  const dot = key.lastIndexOf(".");
  return dot === -1 ? doc.nodes : findNode(doc.nodes, key.slice(0, dot))?.children ?? [];
}

/* ------------------------------------------------------------------
   Writing. Each takes the text and returns the new text.
   ------------------------------------------------------------------ */

function splice(source: string, from: number, to: number, text: string): string {
  return source.slice(0, from) + text + source.slice(to);
}

export function setAttrs(source: string, at: Span, patch: Record<string, string>): string {
  let next = source;
  const added = Object.entries(patch).filter(([name]) => !at.attrs.has(name));
  next = splice(next, at.attrsEnd, at.attrsEnd, added.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join(""));
  // Back to front, so that earlier offsets still hold.
  const changed = Object.entries(patch)
    .flatMap(([name, value]) => { const v = at.attrs.get(name); return v ? [{ ...v, value }] : []; })
    .sort((a, b) => b.from - a.from);
  for (const { from, to, value } of changed) {
    const quote = source[from];
    next = splice(next, from, to, quote + escapeAttr(value, quote) + quote);
  }
  return next;
}

export function setText(source: string, at: Span, text: string): string {
  if (at.selfClosed) return splice(source, at.attrsEnd, at.end, `>${escapeText(text)}</${at.name}>`);
  return splice(source, at.openEnd, at.closeStart, escapeText(text));
}

/** The line break and indent in front of an element that starts its line. */
function lineLead(source: string, start: number): string {
  let from = start;
  while (source[from - 1] === " " || source[from - 1] === "\t") from--;
  if (source[from - 1] !== "\n") return "";
  from -= source[from - 2] === "\r" ? 2 : 1;
  return source.slice(from, start);
}

/** `markup` after `at`, on a line of its own if `at` has one. */
function insertAfter(source: string, at: Span, markup: string): string {
  return splice(source, at.end, at.end, lineLead(source, at.start) + markup);
}

/** `markup` as the last, topmost element of the drawing. */
export function appendShape(source: string, doc: SvgDoc, markup: string): string {
  const last = doc.nodes[doc.nodes.length - 1];
  if (last) return insertAfter(source, last.at, markup);
  const nl = source.includes("\r\n") ? "\r\n" : "\n";
  if (doc.at.selfClosed) {
    return splice(source, doc.at.attrsEnd, doc.at.end, `>${nl}  ${markup}${nl}</${doc.at.name}>`);
  }
  return splice(source, doc.at.openEnd, doc.at.openEnd, `${nl}  ${markup}`);
}

/** The text without an element, nor the line it alone was on. */
export function removeNode(source: string, at: Span): string {
  const alone = /^[ \t]*(\r?\n|$)/.test(source.slice(at.end, at.end + 200));
  return splice(source, at.start - (alone ? lineLead(source, at.start).length : 0), at.end, "");
}

/** Paint an element last among its siblings. */
export function bringToFront(source: string, doc: SvgDoc, node: SvgNode): string {
  const siblings = siblingsOf(doc, node.key);
  const last = siblings[siblings.length - 1];
  if (last === node) return source;
  // The last sibling comes later in the text, so placing the copy first
  // leaves the offsets of the original as they are.
  const markup = source.slice(node.at.start, node.at.end);
  return removeNode(insertAfter(source, last.at, markup), node.at);
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function escapeAttr(s: string, quote = '"'): string {
  const safe = s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return quote === "'" ? safe.replace(/'/g, "&apos;") : safe.replace(/"/g, "&quot;");
}

/* ------------------------------------------------------------------
   Size
   ------------------------------------------------------------------ */

export interface Box { x: number; y: number; w: number; h: number }

/** The part of the plane the file shows. A file may say only how large it is. */
export function viewBoxOf(attrs: Record<string, string>): Box {
  const [x, y, w, h, ...more] = (attrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  if (more.length === 0 && [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) return { x, y, w, h };
  const width = userUnits(attrs.width), height = userUnits(attrs.height);
  return width > 0 && height > 0 ? { x: 0, y: 0, w: width, h: height } : { x: 0, y: 0, w: 800, h: 600 };
}

/* ------------------------------------------------------------------
   Paint. A `style` declaration beats a rule of the file's stylesheet,
   and that beats an attribute such as `fill`.
   ------------------------------------------------------------------ */

const declaration = (name: string) => new RegExp(`((?:^|;)\\s*${name}\\s*:\\s*)([^;]*)`, "i");

/** What `node` itself says about `name`, or "" when it leaves it to others. */
export function paintOf(node: SvgNode, name: string): string {
  return declaration(name).exec(node.attrs.style ?? "")?.[2].trim() ?? node.attrs[name] ?? "";
}

/** Set `name` on `node` in the place where nothing else in the file can hide it. */
export function setPaint(source: string, doc: SvgDoc, node: SvgNode, name: string, value: string): string {
  const style = node.attrs.style ?? "";
  if (declaration(name).test(style)) {
    return setAttrs(source, node.at, { style: style.replace(declaration(name), (_, lead) => lead + value) });
  }
  if (!doc.styled) return setAttrs(source, node.at, { [name]: value });
  const kept = style.trim().replace(/;$/, "");
  return setAttrs(source, node.at, { style: `${kept && `${kept}; `}${name}: ${value}` });
}

/* ------------------------------------------------------------------
   Moving
   ------------------------------------------------------------------ */

/** The attributes that place a shape, per axis. A path has none. */
const PLACED_BY: Partial<Record<SvgNode["kind"], [string[], string[]]>> = {
  rect: [["x"], ["y"]],
  text: [["x"], ["y"]],
  circle: [["cx"], ["cy"]],
  ellipse: [["cx"], ["cy"]],
  line: [["x1", "x2"], ["y1", "y2"]],
};

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const LENGTH = new RegExp(`^\\s*(${NUMBER})(px)?\\s*$`, "i");
const LEADING_TRANSLATE = new RegExp(`^\\s*translate\\(\\s*(${NUMBER})(?:[\\s,]+(${NUMBER}))?\\s*\\)\\s*`, "i");

/** Without the noise of adding decimals in binary, as in 0.1 + 0.2. */
const tidy = (n: number) => String(+n.toPrecision(10));

/** A coordinate in user units, or NaN for one in a unit or percentage
    whose size depends on where it is drawn. */
export function userUnits(value: string | undefined): number {
  const m = LENGTH.exec(value?.trim() || "0");
  return m ? +m[1] : NaN;
}

function shifted(value: string | undefined, by: number): string {
  return tidy(userUnits(value) + by) + (LENGTH.exec(value ?? "")?.[2] ?? "");
}

/**
 * The attributes that move `node` by (dx, dy) in its parent's space, or
 * null when it stays put. Coordinates in user units are moved themselves.
 * A path has none, other units would have to be guessed at, and a shape
 * with a transform reads its coordinates along turned or scaled axes, so
 * those are moved by a translation in front of the transform they have.
 */
export function moveBy(node: SvgNode, dx: number, dy: number): Record<string, string> | null {
  if (node.kind === "g" || node.kind === "foreign" || (!dx && !dy)) return null;
  // Parts of a text can carry positions of their own, which its x and y do not move.
  const inParts = node.kind === "text" && node.text === null;
  const axes = inParts ? undefined : PLACED_BY[node.kind];
  const transform = node.attrs.transform?.trim() ?? "";
  if (axes && !transform && axes.flat().every((a) => !Number.isNaN(userUnits(node.attrs[a])))) {
    const move = (names: string[], by: number) =>
      (by ? names.map((a) => [a, shifted(node.attrs[a], by)] as const) : []);
    return Object.fromEntries([...move(axes[0], dx), ...move(axes[1], dy)]);
  }
  const lead = LEADING_TRANSLATE.exec(transform);
  const rest = lead ? transform.slice(lead[0].length) : transform;
  const to = `translate(${tidy(+(lead?.[1] ?? 0) + dx)} ${tidy(+(lead?.[2] ?? 0) + dy)})`;
  return { transform: rest ? `${to} ${rest}` : to };
}

/* ------------------------------------------------------------------
   New shapes
   ------------------------------------------------------------------ */

const PAINT = { fill: "#6c5ce7", stroke: "#2d3436" };

/** New shapes, as they are in a drawing of 800 by 600. In another they take
    up as much of it: these numbers would lie outside an icon of 24 by 24.
    `at` is for the coordinates and `long` for the lengths. */
type Scale = (n: number) => string;
const NEW_SHAPE: Record<SvgShapeKind, (atX: Scale, atY: Scale, long: Scale) => Record<string, string>> = {
  rect: (x, y, l) => ({ ...PAINT, "stroke-width": l(2), x: x(100), y: y(100), width: l(160), height: l(100), rx: l(8) }),
  circle: (x, y, l) => ({ ...PAINT, "stroke-width": l(2), cx: x(200), cy: y(200), r: l(60) }),
  ellipse: (x, y, l) => ({ ...PAINT, "stroke-width": l(2), cx: x(200), cy: y(200), rx: l(80), ry: l(50) }),
  line: (x, y, l) => ({ stroke: PAINT.stroke, "stroke-width": l(2), x1: x(100), y1: y(100), x2: x(300), y2: y(200) }),
  path: (x, y, l) => ({
    ...PAINT, "stroke-width": l(2), fill: "none",
    d: `M ${x(100)} ${y(180)} C ${x(150)} ${y(80)}, ${x(250)} ${y(80)}, ${x(300)} ${y(180)}`,
  }),
  text: (x, y, l) => ({ x: x(120), y: y(200), fill: PAINT.stroke, "font-size": l(24), "font-family": "Inter, sans-serif" }),
  g: () => ({}),
};

/** Markup for a new shape in a drawing that shows `box`. */
export function shapeMarkup(kind: SvgShapeKind, box: Box): string {
  const k = Math.min(box.w / 800, box.h / 600);
  const places = Math.max(0, Math.ceil(-Math.log10(k)) + 1);
  const round = (n: number) => String(+n.toFixed(Math.min(20, places)));
  const attrs = NEW_SHAPE[kind](
    (n) => round(box.x + (box.w - 800 * k) / 2 + n * k),
    (n) => round(box.y + (box.h - 600 * k) / 2 + n * k),
    (n) => round(n * k),
  );
  const id = `${kind}_${Math.random().toString(36).slice(2, 8)}`;
  const written = Object.entries({ id, ...attrs }).map(([name, v]) => ` ${name}="${escapeAttr(v)}"`).join("");
  return kind === "text" ? `<text${written}>Hello SVG</text>` : `<${kind}${written}/>`;
}
