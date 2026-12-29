/* ============================================================
   sparkBook · src/editor/RichEditor/toMarkdown.ts

   The rich editor's document as Markdown. An edit rewrites the whole
   file, so whatever is written here must read back as the same
   document, including the parts nobody touched.
   ============================================================ */
import { Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { MarkdownSerializer, MarkdownSerializerState, defaultMarkdownSerializer } from "@tiptap/pm/markdown";

/** Fields the library's typings mark internal. */
type State = MarkdownSerializerState & {
  out: string;
  atBlockStart: boolean;
  inTightList: boolean;
  inAutolink?: boolean;
  atBlank(): boolean;
  flushClose(size?: number): void;
};

/** A line break inside text, while it is being written. The library drops
    whatever follows a real one when it moves spaces out of emphasis. */
const BREAK = "\uFDD1";

/** One line of text, with everything Markdown would read as markup escaped. */
function escapeLine(state: State, line: string, atLineStart: boolean): string {
  const text = state.esc(line, atLineStart).replace(/&(?=#?\w+;)|<(?=[a-z/!?])/gi, "\\$&");
  if (!atLineStart) return text;
  return text
    .replace(/^\+$/, "\\+")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    // What underlines a heading or a table header.
    .replace(/^(?==+\s*$)|^(?=[|:][\s|:-]*$)/, "\\");
}

const isBroken = (node: PMNode) => {
  let broken = false;
  node.forEach((child) => { broken ||= child.type.name === "hardBreak"; });
  return broken;
};

const isCode = (mark: Mark) => mark.type.name === "code";
const isEmptyParagraph = (node: PMNode) => node.type.name === "paragraph" && node.childCount === 0;

/** How many siblings of the same type stand right before this one. */
function runBefore(node: PMNode, parent: PMNode, index: number): number {
  let n = 0;
  while (index - n > 0 && parent.child(index - n - 1).type === node.type) n++;
  return n;
}

const serializer = new MarkdownSerializer(
  {
    blockquote: defaultMarkdownSerializer.nodes.blockquote,
    paragraph: defaultMarkdownSerializer.nodes.paragraph,
    text(s, node, parent) {
      const state = s as State;
      if (state.inAutolink) return state.text(node.text!, false);
      const lines = node.text!.split(BREAK);
      lines.forEach((full, i) => {
        // A "#" heading is one line; it shows a line break as a space.
        if (i) state.text(parent.type.name === "heading" && !isBroken(parent) ? " " : "\n", false);
        const atLineStart = state.atBlockStart || state.atBlank();
        // Indentation would make it code, and trailing spaces a line break.
        let line = atLineStart ? full.replace(/^[ \t]+/, "") : full;
        if (i < lines.length - 1) line = line.replace(/[ \t]+$/, "");
        state.text(escapeLine(state, line, atLineStart), false);
      });
    },
    hardBreak(state, node, parent, index) {
      if (parent.type.name === "heading" && parent.attrs.level > 2) state.write(" ");
      else defaultMarkdownSerializer.nodes.hard_break(state, node, parent, index);
    },
    heading(s, node) {
      const state = s as State;
      // Only an underlined heading can hold a line break, and there are
      // underlines for two levels.
      if (isBroken(node) && node.attrs.level < 3) {
        state.renderInline(node);
        state.text(node.attrs.level === 1 ? "\n===" : "\n---", false);
        return state.closeBlock(node);
      }
      state.write(`${"#".repeat(node.attrs.level)} `);
      const from = state.out.length;
      state.renderInline(node, false);
      // Closing "#"s are decoration to Markdown, so real ones are escaped.
      state.out = state.out.slice(0, from) + state.out.slice(from).replace(/(^|\s)(#+\s*)$/, "$1\\$2");
      state.closeBlock(node);
    },
    horizontalRule(state, node, parent, index) {
      // "---" opens front matter at the top of a file, and underlines a
      // heading below the text of a list item.
      state.write(parent.type.name === "doc" && index > 0 ? "---" : "***");
      state.closeBlock(node);
    },
    listItem(s, node) {
      const state = s as State;
      const { checked } = node.attrs;
      const isTask = checked !== null;
      // The editor starts every item with a paragraph, empty when the
      // file starts it with something else. A task starts with its mark.
      const first = !isTask && node.childCount > 1 && isEmptyParagraph(node.child(0)) ? 1 : 0;
      node.forEach((child, _, i) => {
        if (i < first) return;
        if (isTask && i === 0) {
          state.write(checked ? "[x]" : "[ ]");
          if (child.childCount) state.write(" ");
          state.renderInline(child, false);
          return state.closeBlock(child);
        }
        // Text right below text, or below a quote or a list, would join it.
        const joins = child.type.name === "paragraph"
          && ["paragraph", "blockquote", "bulletList", "orderedList"].includes(node.child(Math.max(first, i - 1)).type.name);
        if (i > first && state.inTightList && !joins) state.flushClose(1);
        state.render(child, node, i);
      });
    },
    // Neighbouring lists take turns with their markers: with the same one
    // they would be a single list.
    bulletList(state, node, parent, index) {
      const marker = runBefore(node, parent, index) % 2 ? "* " : "- ";
      state.renderList(node, "  ", () => marker);
    },
    orderedList(state, node, parent, index) {
      const start = Number(node.attrs.start);
      const width = String(start + node.childCount - 1).length;
      const delimiter = runBefore(node, parent, index) % 2 ? ") " : ". ";
      state.renderList(node, " ".repeat(width + 2), (i) => String(start + i).padStart(width) + delimiter);
    },
    codeBlock(state, node) {
      const language: string = node.attrs.language || "";
      const mark = language.includes("`") ? "~" : "`";
      const runs = node.textContent.match(new RegExp(`${mark}{3,}`, "g")) ?? [];
      const fence = mark.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
      state.write(`${fence}${language}\n`);
      if (node.childCount) state.text(`${node.textContent}\n`, false);
      state.write(fence);
      state.closeBlock(node);
    },
  },
  {
    italic: { open: "*", close: "*", mixable: true, expelEnclosingWhitespace: true },
    bold: { open: "**", close: "**", mixable: true, expelEnclosingWhitespace: true },
    strike: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true },
    link: defaultMarkdownSerializer.marks.link,
    code: defaultMarkdownSerializer.marks.code,
  },
);

/**
 * `doc` with emphasis pulled in to where Markdown can start and end it:
 * never at a space, and not at punctuation with a letter on the other
 * side. "**Note:**this" would show its asterisks.
 */
function settleMarks(doc: PMNode): PMNode {
  const tr = new Transform(doc);
  doc.descendants((block, pos) => {
    if (!block.isTextblock || block.type.spec.code) return;
    const start = pos + 1;
    let text = ""; // one character per position; code counts as its backticks
    block.forEach((child) => {
      text += !child.isText ? "\n" : child.marks.some(isCode) ? "`".repeat(child.nodeSize) : child.text!;
    });
    const byLetter = (at: number) => /[\p{L}\p{N}]/u.test(text[at] ?? "");
    block.forEach((child, from, i) => {
      for (const mark of child.marks) {
        if (!["bold", "italic", "strike"].includes(mark.type.name)) continue;
        if (i > 0 && mark.isInSet(block.child(i - 1).marks)) continue;
        let to = from;
        for (let j = i; j < block.childCount && mark.isInSet(block.child(j).marks); j++) to += block.child(j).nodeSize;
        const run = text.slice(from, to);
        const head = (byLetter(from - 1) ? /^[\s\p{P}\p{S}]+/u : /^\s+/).exec(run)?.[0].length ?? 0;
        const tail = (byLetter(to) ? /[\s\p{P}\p{S}]+$/u : /\s+$/).exec(run)?.[0].length ?? 0;
        if (head) tr.removeMark(start + from, start + from + head, mark);
        if (tail) tr.removeMark(start + to - tail, start + to, mark);
      }
    });
  });
  return tr.doc;
}

/**
 * The marks of each child of `block` from the outermost in: the one that
 * reaches furthest goes around the others, as the author would write it.
 * The editor keeps them in one fixed order.
 */
function nestMarks(block: PMNode): PMNode[] {
  const children: PMNode[] = [];
  block.forEach((child) => children.push(child));
  const has = (i: number, mark: Mark) => i in children && mark.isInSet(children[i].marks);
  return children.map((child, i) => {
    const marks = child.marks.map((mark) => {
      let from = i;
      let to = i;
      while (has(from - 1, mark)) from--;
      while (has(to + 1, mark)) to++;
      const inner = isCode(mark) ? 2 : mark.type.name === "link" ? 1 : 0;
      return { mark, from, to, inner };
    });
    // Code is innermost at any length: nothing inside backticks is markup.
    marks.sort((a, b) => Number(a.inner === 2) - Number(b.inner === 2) || a.from - b.from || b.to - a.to || a.inner - b.inner);
    const ordered = marks.map((m) => m.mark);
    if (!child.isText) return child.mark(ordered);
    const line = child.text!.replaceAll("\n", child.marks.some(isCode) ? " " : BREAK);
    return block.type.schema.text(line).mark(ordered);
  });
}

function nestAll(node: PMNode): PMNode {
  if (node.isLeaf || node.type.spec.code) return node;
  if (node.isTextblock) return node.copy(Fragment.fromArray(nestMarks(node)));
  const children: PMNode[] = [];
  node.forEach((child) => children.push(nestAll(child)));
  return node.copy(Fragment.fromArray(children));
}

/** The library's writer, one to a block. It searches all it has written at
    every step, so a whole file in one takes seconds from 250 KB on. */
const Writer = MarkdownSerializerState as unknown as
  new (nodes: typeof serializer.nodes, marks: typeof serializer.marks, options: object) => State;

const written = new WeakMap<PMNode, { place: string; text: string }>();

function writeBlock(block: PMNode, doc: PMNode, index: number): string {
  // What besides the block itself decides how it is written.
  const place = `${index > 0}, ${/List$/.test(block.type.name) && runBefore(block, doc, index) % 2}`;
  const known = written.get(block);
  if (known?.place === place) return known.text;
  const state = new Writer(serializer.nodes, serializer.marks, {});
  const alone = doc.type.create(null, block);
  state.render(nestAll(settleMarks(alone)).child(0), doc, index);
  written.set(block, { place, text: state.out });
  return state.out;
}

export function toMarkdown(doc: PMNode): string {
  const blocks: string[] = [];
  doc.forEach((block, _, i) => { blocks.push(writeBlock(block, doc, i)); });
  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}
