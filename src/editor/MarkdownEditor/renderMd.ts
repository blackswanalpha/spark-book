/* ============================================================
   sparkBook · src/editor/MarkdownEditor/renderMd.ts
   Tiny, safe, dependency-free markdown renderer, for GitHub's kind of
   Markdown. Supports:
     • headings #…######, and underlined with === or ---
     • unordered (-) and ordered (1.) lists, nested, and task
       lists with a check box for each [ ] and [x]
     • > blockquotes, with blocks of any kind inside
     • tables, with a column to the side its marks say
     • ``` or ~~~ fenced code blocks (rendered as <pre><code>), and
       code by indentation
     • --- horizontal rule
     • the text inside them, see inline.ts
     • front matter, shown as code
   Comments are left out. Footnotes and HTML are shown as they are
   written.
   Output is HTML-escaped before any markdown rules apply, so
   user input is never injected as raw HTML.
   ============================================================ */
import { toEditorText } from "@editor/shared/text/lineEndings";
import { TASK } from "@editor/shared/text/tasks";
import { define, esc, inline, isDefined, type References } from "./inline";

/** An opening fence: three or more backticks or tildes, then anything. A
    backtick after a backtick fence makes it inline code instead. */
const FENCE = /^( {0,3})(?:(`{3,})([^`]*)|(~{3,})(.*))$/s;

/** A rule: three or more of the same mark. */
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ \t]?/;
/** Indentation, bullet or number, and the text after a space. */
const MARKER = /^( {0,3})([-*+]|(\d{1,9})[.)])(?:([ \t]+)(.*))?$/s;
/** Put before a line that goes on from the text above it, though it is
    indented less. However deep that text is, the line starts no block.
    A noncharacter, as HELD is. */
const GOES_ON = "\uFDD2";
/** Lists and quotes inside each other beyond this are shown as text. */
const DEEPEST = 32;
/** Makes a heading of the text above it. */
const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const INDENTED = /^(?: {4}| {0,3}\t)/;
/** Empty cells a table may get at the ends of short rows. A wide header
    over many of them would make more than the browser can show. */
const MOST_ADDED = 65_536;

const isBlank = (line: string) => line.trim() === "";
const columns = (space: string, from: number) => {
  let at = from;
  for (const c of space) at += c === "\t" ? 4 - (at % 4) : 1;
  return at - from;
};

/** A line that ends the paragraph above it. Of the numbers only 1 does:
    another one at the start of a line is mostly part of a sentence. */
function startsBlock(line: string): boolean {
  return FENCE.test(line) || /^ {0,3}(?:#{1,6}\s|>|<!--|(?:[-*+]|1[.)])[ \t]+\S)/.test(line) || RULE.test(line);
}

interface Marker {
  /** Items with the same one are in one list. */
  kind: string;
  number: number;
  /** How far the lines of its item are indented. */
  width: number;
  text: string;
}

function markerOf(line: string): Marker | null {
  const m = MARKER.exec(line);
  if (!m || RULE.test(line)) return null;
  const [, indent, mark, number = "1", gap = "", text = ""] = m;
  const from = indent.length + mark.length;
  const wide = columns(gap, from);
  // Text set off by five or more spaces keeps all but one of them.
  const [space, rest] = !text ? [1, ""] : wide > 4 ? [1, " ".repeat(wide - 1) + text] : [wide, text];
  return { kind: mark.slice(-1), number: Number(number), width: from + space, text: rest };
}

/** `line` without its first `width` columns, or null when it is indented
    less. A tab that is left over becomes spaces, except in code. */
function dedent(line: string, width: number, above: Pick<Tail, "inCode">): string | null {
  let at = 0;
  while (line[at] === " ") at++;
  if (line[at] !== "\t") return at < width ? null : line.slice(width);
  const space = /^[ \t]*/.exec(line)![0];
  const wide = columns(space, 0);
  if (wide < width) return null;
  if (!above.inCode()) return " ".repeat(wide - width) + line.slice(space.length);
  for (at = 0; columns(space.slice(0, at), 0) < width;) at++;
  return line.slice(at);
}

/** Answers two questions about the last line of a list item. Most items are
    never asked, so the lines are read when one is. */
class Tail {
  private read = 0;
  private text = false;
  private table = false;
  /** What ends the code it is in. */
  private close: RegExp | null = null;
  constructor(private readonly lines: string[]) {}

  /** Whether it is text, which a line without indentation goes on from. */
  isText(): boolean { this.catchUp(); return this.text; }
  inCode(): boolean { this.catchUp(); return this.close !== null; }

  private catchUp(): void {
    for (; this.read < this.lines.length; this.read++) {
      const line = this.lines[this.read];
      const bare = line.replace(/^(?:\s*(?:>|(?:[-*+]|\d{1,9}[.)])(?=\s)))*\s*/, "");
      const fence = FENCE.exec(bare);
      if (this.close) {
        if (this.close.test(bare)) this.close = null;
        this.text = false;
      } else if (fence) {
        this.close = closing(fence);
        this.text = false;
      } else {
        this.table = bare !== "" && (this.table || (this.read > 0 && columnsAt(this.lines, this.read - 1) !== null));
        this.text = bare !== "" && !this.table && !/^#{1,6}\s/.test(bare) && !RULE.test(line);
      }
    }
  }
}

/** Whether `line`, which is outside the item or quote, belongs to the text
    at the end of it. */
const goesOnFrom = (tail: Tail, line: string) => !MARKER.test(line) && !startsBlock(line) && tail.isText();
const asGoingOn = (line: string) => (line.startsWith(GOES_ON) ? line : GOES_ON + line.trimStart());

function closing(fence: RegExpExecArray): RegExp {
  const marks = fence[2] ?? fence[4];
  return new RegExp(`^ {0,3}${marks[0]}{${marks.length},}\\s*$`);
}

/** The line under the header of a table: bars, dashes and colons. */
const MARKS = /^ {0,3}[|:-][ \t|:-]*$/;

function cellsOf(row: string): string[] {
  const cells: string[] = [];
  const pieces = row.trim().replace(/^\|/, "").split("|");
  let cell = "";
  pieces.forEach((piece, i) => {
    cell += piece;
    // "\|" is a bar in the text, in code too.
    if (i < pieces.length - 1 && cell.endsWith("\\")) { cell = `${cell.slice(0, -1)}|`; return; }
    cells.push(cell.trim());
    cell = "";
  });
  if (pieces[pieces.length - 1] === "" && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

/** The attribute for the cells of each column, when a table starts on line
    `i`. Null when none does. */
function columnsAt(lines: string[], i: number): string[] | null {
  const marks = lines[i + 1];
  if (!marks || !lines[i].includes("|") || lines[i].startsWith(GOES_ON) || !MARKS.test(marks) || UNDERLINE.test(marks) || markerOf(marks)) return null;
  const columns = cellsOf(marks);
  if (columns.length !== cellsOf(lines[i]).length || !columns.every((c) => /^:?-+:?$/.test(c))) return null;
  return columns.map((c) => (c.endsWith(":") ? ` align="${c[0] === ":" ? "center" : "right"}"` : c[0] === ":" ? ' align="left"' : ""));
}

function tableAt(lines: string[], start: number, columns: string[], shown: Shown): Part {
  const row = (tag: string, cells: string[]) =>
    `<tr>${columns.map((align, i) => `<${tag}${align}>${inline(esc(cells[i] ?? ""), shown.references)}</${tag}>`).join("")}</tr>`;
  const rows: string[] = [];
  let i = start + 2;
  for (let added = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line) || startsBlock(line) || MARKER.test(line) || INDENTED.test(line) || line.startsWith(GOES_ON)) break;
    const cells = cellsOf(line);
    added += Math.max(0, columns.length - cells.length);
    if (added > MOST_ADDED) break;
    rows.push(row("td", cells));
  }
  const body = rows.length ? `<tbody>${rows.join("")}</tbody>` : "";
  return { html: `<div class="md-table"><table><thead>${row("th", cellsOf(lines[start]))}</thead>${body}</table></div>`, end: i };
}

interface Part {
  /** Empty for a block that shows nothing. */
  html: string;
  /** The line after its last. */
  end: number;
  /** A paragraph's text, as a list without blank lines shows it. */
  bare?: string;
  isTask?: boolean;
}

interface Shown {
  references: References;
  tables: boolean;
}

/** The blocks in `lines`, the first of which is `at` lines into the
    outermost block. */
function partsOf(lines: string[], at: number, depth: number, inItem: boolean, shown: Shown): { parts: Part[]; apart: boolean } {
  const parts: Part[] = [];
  let apart = false;
  for (let i = 0; i < lines.length;) {
    if (isBlank(lines[i])) { i++; continue; }
    apart ||= parts.length > 0 && isBlank(lines[i - 1]);
    parts.push(partAt(lines, i, at, depth, inItem && parts.length === 0, shown));
    i = parts[parts.length - 1].end;
  }
  return { parts, apart };
}

function listAt(lines: string[], start: number, at: number, depth: number, first: Marker, shown: Shown): Part {
  const items: Part[][] = [];
  let loose = false;
  let end = start;
  let marker: Marker | null = first;
  for (let i = start; marker?.kind === first.kind;) {
    loose ||= i > end;
    const from = i++;
    const body = [marker.text];
    const tail = new Tail(body);
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (isBlank(line)) {
        // An item that has not begun by now is empty.
        if (body.length === 1 && isBlank(body[0])) break;
        body.push("");
        continue;
      }
      const inside = dedent(line, marker.width, tail);
      if (inside !== null) {
        body.push(inside);
      } else if (goesOnFrom(tail, line)) {
        body.push(asGoingOn(line));
      } else break;
    }
    // Blank lines at the end are between this and what follows.
    while (body.length > 1 && isBlank(body[body.length - 1])) body.pop();
    end = from + body.length;
    const { parts, apart } = partsOf(body, at + from, depth + 1, true, shown);
    loose ||= apart;
    items.push(parts);
    while (i < lines.length && isBlank(lines[i])) i++;
    marker = i < lines.length ? markerOf(lines[i]) : null;
  }
  const html = items.map((parts) =>
    `<li${parts[0]?.isTask ? ' class="task"' : ""}>${parts.map((p) => (loose ? p.html : p.bare ?? p.html)).join("")}</li>`).join("");
  const isBullet = /[-*+]/.test(first.kind);
  const from = isBullet || first.number === 1 ? "" : ` start="${first.number}"`;
  return { html: isBullet ? `<ul>${html}</ul>` : `<ol${from}>${html}</ol>`, end };
}

/** The block that starts on line `i`, which is not blank. */
function partAt(lines: string[], start: number, at: number, depth: number, opensItem: boolean, shown: Shown): Part {
  let i = start;
  const ln = lines[i];

  const fence = FENCE.exec(ln);
  if (fence) {
    const lang = (fence[3] ?? fence[5]).trim().split(/\s/)[0];
    const close = closing(fence);
    const buf: string[] = [];
    i++;
    // Its lines lose as much space in front as the fence has.
    const space = new RegExp(`^ {0,${fence[1].length}}`);
    while (i < lines.length && !close.test(lines[i])) {
      buf.push(fence[1] ? lines[i].replace(space, "") : lines[i]);
      i++;
    }
    return { html: `<pre data-lang="${esc(lang)}"><code>${esc(buf.join("\n"))}</code></pre>`, end: i + 1 };
  }

  const h = ln.match(/^ {0,3}(#{1,6})\s+(.*)$/);
  if (h) {
    const lvl = h[1].length;
    return { html: `<h${lvl}>${inline(esc(withoutMarks(h[2])), shown.references)}</h${lvl}>`, end: i + 1 };
  }

  if (/^ {0,3}<!--/.test(ln)) {
    while (i < lines.length && !lines[i].includes("-->")) i++;
    const rest = lines.slice(start, ++i).join("\n").replace(/<!--[^]*?(?:-->|$)/g, "").trim();
    return { html: rest && `<p>${inline(esc(rest), shown.references)}</p>`, end: Math.min(i, lines.length) };
  }

  if (RULE.test(ln)) return { html: "<hr/>", end: i + 1 };

  if (depth < DEEPEST) {
    if (QUOTE.test(ln)) {
      const buf: string[] = [];
      const tail = new Tail(buf);
      for (; i < lines.length && !isBlank(lines[i]); i++) {
        if (QUOTE.test(lines[i])) buf.push(lines[i].replace(QUOTE, ""));
        else if (goesOnFrom(tail, lines[i])) buf.push(asGoingOn(lines[i]));
        else break;
      }
      const { parts } = partsOf(buf, at + start, depth + 1, false, shown);
      return { html: `<blockquote>${parts.map((p) => p.html).join("")}</blockquote>`, end: i };
    }
    const marker = markerOf(ln);
    if (marker) return listAt(lines, start, at, depth, marker, shown);
  }

  if (INDENTED.test(ln)) {
    const buf: string[] = [];
    for (; i < lines.length && (isBlank(lines[i]) || INDENTED.test(lines[i])); i++) buf.push(dedent(lines[i], 4, { inCode: () => true }) ?? "");
    while (isBlank(buf[buf.length - 1])) { buf.pop(); i--; }
    return { html: `<pre><code>${esc(buf.join("\n"))}</code></pre>`, end: i };
  }

  if (isDefined(ln, shown.references)) return { html: "", end: i + 1 };

  const columns = shown.tables ? columnsAt(lines, i) : null;
  if (columns) return tableAt(lines, i, columns, shown);

  // Paragraph. It always takes the first line: that line reached here
  // because no rule above accepts it, so leaving it would loop forever.
  let text = "";
  let under: RegExpExecArray | null = null;
  for (;;) {
    const line = lines[i++].replace(GOES_ON, "").trimStart();
    const goesOn = i < lines.length && !isBlank(lines[i]);
    under = goesOn ? UNDERLINE.exec(lines[i]) : null;
    if (!goesOn || under || startsBlock(lines[i]) || (shown.tables && columnsAt(lines, i))) {
      text += line.trimEnd();
      break;
    }
    text += withBreak(line);
  }
  if (under) {
    const lvl = under[1][0] === "=" ? 1 : 2;
    return { html: `<h${lvl}>${inline(esc(text), shown.references)}</h${lvl}>`, end: i + 1 };
  }
  const task = opensItem ? TASK.exec(text) : null;
  if (!task) {
    const bare = inline(esc(text), shown.references);
    return { html: `<p>${bare}</p>`, bare, end: i };
  }
  const box = `<input type="checkbox" data-line="${at + start}"${task[1] === " " ? "" : " checked"}>`;
  const bare = box + inline(esc(text.slice(task[0].length)), shown.references);
  return { html: `<p>${bare}</p>`, bare, end: i, isTask: true };
}

/** The text of a heading without the marks that may close it. */
function withoutMarks(text: string): string {
  const all = text.trimEnd();
  if (!all.endsWith("#")) return all;
  let end = all.length;
  while (all[end - 1] === "#") end--;
  return end === 0 || /\s/.test(all[end - 1]) ? all.slice(0, end) : all;
}

/** A line of a paragraph and what is between it and the next: a space, or
    a break after two spaces or a backslash. */
function withBreak(line: string): string {
  const last = line[line.length - 1];
  if (last === " ") return line.trimEnd() + (line[line.length - 2] === " " ? "\n" : " ");
  if (last !== "\\") return `${line} `;
  return /[^\\](?:\\\\)*$/.test(line.slice(0, -1)) || line === "\\" ? `${line.slice(0, -1)}\n` : `${line} `;
}

export interface Block {
  /** One element. The boxes of a task list say in `data-line` how many
      lines below the start of the block they are. */
  html: string;
  /** The line of the source it starts on, from 0. */
  line: number;
}

/** What the document defines for its links, wherever it does. In code and
    inside a paragraph such a line is text. */
function referencesIn(lines: string[]): References {
  const found: References = new Map();
  if (!lines.some((line) => line.includes("]:"))) return found;
  /** Whether a block may begin here. */
  let begins = true;
  let quoted = false;
  let close: RegExp | null = null;
  for (const whole of lines) {
    const line = whole.replace(/^(?: {0,3}>[ \t]?)+/, "");
    begins ||= line !== whole && !quoted;
    quoted = line !== whole;
    const fence = close ? null : FENCE.exec(line);
    if (fence) close = closing(fence);
    else if (close) {
      if (close.test(line)) { close = null; begins = true; }
    } else {
      begins = (begins && (define(line, found) || INDENTED.test(line))) || isBlank(line) || RULE.test(line)
        || /^ {0,3}#{1,6}\s|-->\s*$/.test(line) || (!begins && UNDERLINE.test(line));
    }
  }
  return found;
}

/** A document that has been rendered, kept so that the next one, which
    mostly differs in one line, takes its blocks from it. */
export interface Rendered {
  /** The blocks that show something. */
  blocks: Block[];
  lines: string[];
  /** Every block, and how many of its lines are front matter. */
  all: Block[];
  front: number;
  references: References;
}

const sameReferences = (a: References, b: References) => a.size === b.size
  && [...a].every(([key, to]) => b.get(key)?.href === to.href && b.get(key)?.title === to.title);

/** The document as HTML, block by block. `was` is the document before an
    edit: only the blocks the edit can have changed are read again. */
export function render(src: string, was: Rendered | null = null, tables = true): Rendered {
  const lines = toEditorText(src).split("\n");
  const shown = { references: referencesIn(lines), tables };
  const front = frontMatter(lines);
  const all: Block[] = [];
  let i = front;

  // The lines at either end that are as they were.
  let head = 0;
  let tail = 0;
  if (was && was.front === front && sameReferences(was.references, shown.references)) {
    const most = Math.min(lines.length, was.lines.length);
    while (head < most && lines[head] === was.lines[head]) head++;
    while (tail < most - head && lines[lines.length - 1 - tail] === was.lines[was.lines.length - 1 - tail]) tail++;
    // A block ends where the next one begins, which it finds by reading that
    // one's first line, and the one below in case a table begins there.
    for (let k = 0; k + 1 < was.all.length && was.all[k + 1].line + 1 < head; k++) {
      all.push(was.all[k]);
      i = was.all[k + 1].line;
    }
  }
  if (front && all.length === 0) {
    all.push({ html: `<pre data-lang="yaml"><code>${esc(lines.slice(1, front - 1).join("\n"))}</code></pre>`, line: 0 });
  }

  const moved = lines.length - (was?.lines.length ?? 0);
  /** The first of the old blocks that may begin where one begins now. */
  let old = all.length;
  while (i < lines.length) {
    if (isBlank(lines[i])) { i++; continue; }
    if (tail && i >= lines.length - tail) {
      while (old < was!.all.length && was!.all[old].line + moved < i) old++;
      // From here on it is the same text, read from the same place.
      if (was!.all[old]?.line + moved === i) {
        for (const block of was!.all.slice(old)) all.push(moved ? { html: block.html, line: block.line + moved } : block);
        break;
      }
    }
    const { html, end } = partAt(lines, i, -i, 0, false, shown);
    all.push({ html, line: i });
    i = end;
  }
  return { blocks: all.filter((b) => b.html), lines, all, front, references: shown.references };
}

export const renderBlocks = (src: string, tables = true): Block[] => render(src, null, tables).blocks;

/** How many lines the front matter takes. */
function frontMatter(lines: string[]): number {
  if (lines[0].trimEnd() !== "---" || !/^[\w"'-]+[ \t]*:/.test(lines[1] ?? "")) return 0;
  return lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) + 1;
}

export const renderMd = (src: string, tables = true): string => renderBlocks(src, tables).map((b) => b.html).join("\n");
