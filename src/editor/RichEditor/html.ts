/* ============================================================
   sparkBook · src/editor/RichEditor/html.ts

   HTML in the rich-text surface. The editor's schema holds plain
   prose. Everything else in a file (the head, styles, scripts,
   comments, classes, layout tags) is dropped when the file is parsed,
   and the first edit would write what is left back. Such a file opens
   read-only.
   ============================================================ */
import { createDocument, getHTMLFromFragment, type AnyExtension } from "@tiptap/core";
import { listOf, schemaFor, type RichContent } from "./markdown";

/** Tags the schema has a node or mark for, by the name it writes. */
const KEPT_TAGS: Record<string, string> = {
  p: "p", h1: "h1", h2: "h2", h3: "h3", h4: "h4", h5: "h5", h6: "h6",
  ul: "ul", ol: "ol", li: "li", blockquote: "blockquote", pre: "pre", hr: "hr", br: "br",
  strong: "strong", b: "strong", em: "em", i: "em", s: "s", del: "s", strike: "s", code: "code", a: "a",
};

/** What the attributes on kept tags must look like to be kept too. */
const KEPT_ATTRIBUTES: Record<string, Record<string, RegExp>> = {
  a: { href: /^/, title: /^/, target: /^/, rel: /^/, class: /^/ },
  ol: { start: /^\d+$/, type: /^/ },
  pre: { class: /^rich-code$/ },
};

function keepsAttribute(el: Element, name: string, value: string): boolean {
  // The language of a code block. Inline code has nowhere to put one.
  if (el.localName === "code") {
    return name === "class" && el.parentElement?.localName === "pre" && /^language-\S+$/.test(value);
  }
  return KEPT_ATTRIBUTES[el.localName]?.[name]?.test(value) ?? false;
}

/** Names a reader knows, for tags that have one. */
const TAG_NAMES: Record<string, string> = {
  title: "page-level tags", meta: "page-level tags", link: "page-level tags", base: "page-level tags",
  style: "styles", script: "scripts", img: "images", table: "tables",
};

function unsupportedIn(raw: string, page: Document): Set<string> {
  const found = new Set<string>();
  // The parser supplies these when they are missing, so ask the text.
  if (/<(!doctype|html|head|body)\b/i.test(raw)) found.add("page-level tags");
  const walker = page.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Element)) {
      found.add("comments");
      continue;
    }
    const tag = node.localName;
    if (["html", "head", "body"].includes(tag)) continue;
    if (!KEPT_TAGS[tag]) {
      found.add(TAG_NAMES[tag] ?? `<${tag}> tags`);
      continue;
    }
    for (const { name, value } of node.attributes) {
      if (!keepsAttribute(node, name, value)) found.add(`${name} attributes`);
    }
  }
  return found;
}

/** Pasted `html` with a line for each row of a table, and a "|" between
    its cells. Rich text has no tables, and without them the cells of a row ran
    together. A table that only lays out a page is left as it is. */
export function rowsAsLines(html: string): string {
  if (!/<table/i.test(html)) return html;
  const page = document.createElement("template");
  page.innerHTML = html;
  for (const table of page.content.querySelectorAll("table")) {
    if (table.querySelector("table, ul, ol, pre, blockquote, h1, h2, h3, h4, h5, h6, hr, :is(p, div) + :is(p, div)")) continue;
    // A block would end the line it is in.
    for (const block of table.querySelectorAll("p, div")) block.replaceWith(" ", ...block.childNodes, " ");
    const rows = [...table.rows].map((row) => [...row.cells]);
    table.replaceWith(...[...(table.caption ? [[table.caption]] : []), ...rows].map((cells) => {
      const line = document.createElement("p");
      cells.forEach((cell, i) => line.append(...(i ? [" | "] : []), ...cell.childNodes));
      return line;
    }));
  }
  return page.innerHTML;
}

/**
 * The text under `root` with the tags around each run of it. Paragraphs,
 * code tags inside pre, and the order of nested marks are left out: the
 * editor adds or settles those without changing what is said.
 */
function outline(root: Element): string {
  const BREAK = "¶";
  const runs = [{ tags: "", text: BREAK }];
  let collapse = true; // a space here would not be shown
  const boundary = (tag = "") => {
    const last = runs[runs.length - 1];
    if (last.text !== BREAK) last.text = last.text.replace(/ $/, "");
    if (!last.text) runs.pop();
    if (tag || runs[runs.length - 1].text !== BREAK) runs.push({ tags: tag, text: BREAK });
    collapse = true;
  };
  const visit = (node: Node, tags: string[]) => {
    if (node instanceof Text) {
      let text = node.data;
      if (!tags.includes("pre")) text = text.replace(/[ \t\r\n\f]+/g, " ");
      if (collapse) text = text.replace(/^ /, "");
      if (!text) return;
      const key = [...tags].sort().join(" ");
      const last = runs[runs.length - 1];
      if (last.tags === key && last.text !== BREAK) last.text += text;
      else runs.push({ tags: key, text });
      collapse = text.endsWith(" ");
    } else if (node instanceof Element) {
      const tag = KEPT_TAGS[node.localName] ?? node.localName;
      if (tag === "br" || tag === "hr") return boundary(tag);
      const inline = ["strong", "em", "s", "code", "a"].includes(tag);
      const implied = tag === "p" || (tag === "code" && tags.includes("pre"));
      if (!inline) boundary();
      for (const child of node.childNodes) visit(child, implied ? tags : [...tags, tag]);
      if (!inline) boundary();
    }
  };
  for (const child of root.childNodes) visit(child, []);
  boundary();
  return JSON.stringify(runs);
}

/** Judge `raw` for the editor built from `extensions`. */
export function loadHtml(raw: string, extensions: readonly AnyExtension[]): RichContent {
  const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
  const schema = schemaFor(extensions);
  const page = parse(raw);
  const found = unsupportedIn(raw, page);
  const written = getHTMLFromFragment(createDocument(raw, schema).content, schema);
  // Every tag is one the schema has, but it may not allow them together:
  // bold inside a code block comes back as plain code.
  if (found.size === 0 && outline(page.body) !== outline(parse(written).body)) found.add("nested formatting");
  const reasons = [...found];
  if (reasons.length > 3) reasons.splice(3, reasons.length, "more");
  return {
    content: raw,
    readOnlyReason: reasons.length ? `This file has ${listOf(reasons)}.` : null,
    normalises: raw.trim() !== "" && written !== raw.trim(),
  };
}
