/* ============================================================
   sparkBook · src/editor/MarkdownEditor/renderMd.ts
   Tiny, safe, dependency-free markdown renderer. Supports:
     • headings #…######
     • **bold**, *italic*, ~~strike~~, `code`
     • links [text](url)
     • unordered (-) and ordered (1.) lists
     • > blockquotes
     • ``` or ~~~ fenced code blocks (rendered as <pre><code>)
     • --- horizontal rule
   Output is HTML-escaped before any markdown rules apply, so
   user input is never injected as raw HTML.
   ============================================================ */
import { linkTarget } from "@editor/shared/text/links";
import { toEditorText } from "@editor/shared/text/lineEndings";

const ESC: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
function esc(s: string) { return s.replace(/[&<>"']/g, (c) => ESC[c]); }

/** Stands in for a finished tag. A noncharacter, so no document has it. */
const HELD = "\uFDD0";

/** `s` is already escaped, so nothing here escapes it again: that broke
    every address with an "&" in it and showed `&lt;` in code.

    Finished tags are set aside until the end. A later rule matching
    inside one could close its attribute early and turn document text
    into attributes of its own, `onclick` included. */
function inline(s: string): string {
  const tags: string[] = [];
  const hold = (html: string) => HELD + (tags.push(html) - 1) + HELD;
  return s
    .replaceAll(HELD, "")
    .replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`))
    .replace(/!\[([^\]\uFDD0]*)\]\(([^)\s\uFDD0]+)(?:\s+"([^"]*)")?\)/g, (_, alt, src) =>
      hold(`<img alt="${alt}" src="${src}" />`))
    .replace(/\[([^\]]+)\]\(([^)\s\uFDD0]+)(?:\s+"([^"]*)")?\)/g, (_, text, href) =>
      linkTarget(href).kind === "none"
        ? text
        : hold(`<a href="${href}" rel="noreferrer noopener">`) + text + hold("</a>"))
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/  $/gm, "<br/>")
    .replace(/\uFDD0(\d+)\uFDD0/g, (_, i) => tags[i]);
}

/** An opening fence: three or more backticks or tildes, then anything. A
    backtick after a backtick fence makes it inline code instead. */
const FENCE = /^(?:(`{3,})([^`]*)|(~{3,})(.*))$/s;

/** A line that ends the paragraph above it. */
function startsBlock(line: string): boolean {
  return FENCE.test(line) || /^#{1,6}\s|^[-*+]\s|^\d+\.\s|^>/.test(line);
}

export const renderMd = (src: string): string => renderBlocks(src).join("\n");

/** The document as HTML, one element to each string. */
export function renderBlocks(src: string): string[] {
  const lines = toEditorText(src).split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];

    // fenced code block
    const fence = ln.match(FENCE);
    if (fence) {
      const marks = fence[1] ?? fence[3];
      const lang = (fence[2] ?? fence[4]).trim().split(/\s/)[0];
      const close = new RegExp(`^${marks[0]}{${marks.length},}\\s*$`);
      const buf: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      out.push(`<pre data-lang="${esc(lang)}"><code>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }

    // heading
    const h = ln.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inline(esc(h[2]))}</h${lvl}>`);
      i++; continue;
    }

    // hr
    if (/^-{3,}\s*$/.test(ln)) { out.push("<hr/>"); i++; continue; }

    // blockquote
    if (/^>\s?/.test(ln)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, "")); i++; }
      out.push(`<blockquote>${inline(esc(buf.join(" ")))}</blockquote>`);
      continue;
    }

    // unordered list
    if (/^[-*+]\s+/.test(ln)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${inline(esc(lines[i].replace(/^[-*+]\s+/, "")))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // ordered list
    if (/^\d+\.\s+/.test(ln)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${inline(esc(lines[i].replace(/^\d+\.\s+/, "")))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // blank line
    if (ln.trim() === "") { i++; continue; }

    // Paragraph. It always takes the first line: that line reached here
    // because no rule above accepts it, so leaving it would loop forever.
    const para: string[] = [];
    do {
      para.push(lines[i]);
      i++;
    } while (i < lines.length && lines[i].trim() !== "" && !startsBlock(lines[i]));
    out.push(`<p>${inline(esc(para.join(" ")))}</p>`);
  }
  return out;
}
