/* ============================================================
   sparkBook · src/editor/MarkdownEditor/format.ts

   What the formatting buttons and their keys do to the source. Each one
   used again takes its marks away. Lists, quotes and code blocks are for
   whole lines, all that the selection touches.
   ============================================================ */
import { EditorSelection, type ChangeSpec, type EditorState, type Line, type TransactionSpec } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";

type Tree = ReturnType<typeof syntaxTree>;
type Node = Tree["topNode"];

export type InlineKind = "bold" | "italic" | "inlineCode";
export type LineKind = "listBullet" | "listNumber" | "task" | "quote";

const INLINE: Record<InlineKind, { node: string; mark: string }> = {
  bold: { node: "StrongEmphasis", mark: "**" },
  italic: { node: "Emphasis", mark: "_" },
  inlineCode: { node: "InlineCode", mark: "`" },
};

/** What is in front of the text of an item: the indentation and the marks of
    quotes, the bullet or number, and the box of a task. */
const ITEM = /^((?:\s|>)*)(?:([-*+]|\d{1,9}[.)])(?:[ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?)?/;
const QUOTE = /^ {0,3}>[ \t]?/;

/** The nearest `name` with `from` to `to` between its marks. A selection may
    take in the marks as well. */
function enclosing(tree: Tree, name: string, from: number, to: number): { open: Node; close: Node } | null {
  for (const side of [1, -1] as const) {
    for (let node: Node | null = tree.resolveInner(from, side); node; node = node.parent) {
      const { firstChild: open, lastChild: close } = node;
      if (node.name !== name || !open || !close || open.from === close.from) continue;
      if (from === to ? from >= open.to && to <= close.from : from >= open.from && to <= close.to) return { open, close };
    }
  }
  return null;
}

export function toggleInline(state: EditorState, kind: InlineKind): TransactionSpec {
  const { node, mark } = INLINE[kind];
  const tree = ensureSyntaxTree(state, state.selection.main.to, 100) ?? syntaxTree(state);
  return state.changeByRange((range) => {
    const { from, to } = range;
    const without = (changes: ChangeSpec) => {
      const set = state.changes(changes);
      return { changes: set, range: range.map(set) };
    };
    const around = enclosing(tree, node, from, to);
    if (around) {
      const { open, close } = around;
      // Typed to the end of it: the same key goes on without the style.
      if (range.empty && from === close.from) return { range: EditorSelection.cursor(close.to) };
      return without([{ from: open.from, to: open.to }, { from: close.from, to: close.to }]);
    }
    // Between marks with nothing in them yet. Of "**" the asterisk is half.
    const unused = range.empty && (kind === "italic" ? [mark, "*"] : [mark]).find((m) =>
      state.sliceDoc(from - m.length, from) === m && state.sliceDoc(to, to + m.length) === m && (m !== "*" || state.sliceDoc(from - 2, from) !== "**"));
    if (unused) return without({ from: from - unused.length, to: to + unused.length });
    // Underscores beside a letter are part of the word.
    const inWord = /[\p{L}\p{N}]/u.test(state.sliceDoc(from - 1, from) + state.sliceDoc(to, to + 1));
    const marks = kind === "italic" && inWord ? "*" : mark;
    return {
      changes: [{ from, insert: marks }, { from: to, insert: marks }],
      range: EditorSelection.range(range.anchor + marks.length, range.head + marks.length),
    };
  });
}

/** The lines the selection touches. One it only ends at the start of, as a
    triple click does, is not among them, nor are blank ones between others. */
export function linesOf(state: EditorState): Line[] {
  const { doc, selection } = state;
  const lines = new Map<number, Line>();
  for (const { from, to } of selection.ranges) {
    for (let at = from; ;) {
      const line = doc.lineAt(at);
      if (at === from || line.from < to) lines.set(line.number, line);
      at = line.to + 1;
      if (at > to || at > doc.length) break;
    }
  }
  const all = [...lines.values()];
  const filled = all.filter((line) => line.text.trim());
  return filled.length ? filled : all;
}

function itemKind(text: string): LineKind | null {
  const [, , marker, box] = ITEM.exec(text)!;
  return box ? "task" : !marker ? null : /\d/.test(marker) ? "listNumber" : "listBullet";
}

export function toggleLines(state: EditorState, kind: LineKind): TransactionSpec {
  const lines = linesOf(state);
  const has = (text: string) => (kind === "quote" ? QUOTE.test(text) : itemKind(text) === kind);
  const on = lines.every((line) => has(line.text));
  let number = 0;
  const changes = state.changes(lines.map((line) => {
    if (kind === "quote") {
      if (on) return { from: line.from, to: line.from + QUOTE.exec(line.text)![0].length };
      return has(line.text) ? [] : { from: line.from, insert: "> " };
    }
    const [whole, before, marker = "-"] = ITEM.exec(line.text)!;
    const mark = kind === "listNumber" ? `${++number}.` : kind === "listBullet" && /\d/.test(marker) ? "-" : marker;
    return {
      from: line.from + before.length,
      to: line.from + whole.length,
      insert: on ? "" : kind === "task" ? `${mark} [ ] ` : `${mark} `,
    };
  }));
  // With the caret at the start of a line, it goes after the mark.
  return { changes, selection: state.selection.map(changes, 1) };
}

/** The fenced code the selection is in, its fences included. */
function codeAround(tree: Tree, from: number, to: number): Node | null {
  for (const side of [1, -1] as const) {
    for (let node: Node | null = tree.resolveInner(from, side); node; node = node.parent) {
      if (node.name === "FencedCode" && to <= node.to) return node;
    }
  }
  return null;
}

export function toggleCodeBlock(state: EditorState): TransactionSpec {
  const { from, to, anchor, head } = state.selection.main;
  const code = codeAround(ensureSyntaxTree(state, to, 100) ?? syntaxTree(state), from, to);
  if (code) {
    const open = state.doc.lineAt(code.from);
    const end = Math.min(open.to + 1, state.doc.length);
    const { name, from: at } = code.lastChild!;
    // A block that nothing closes goes on to the end.
    if (name !== "CodeMark" || at <= open.to) return { changes: { from: open.from, to: end } };
    const close = state.doc.lineAt(at);
    return { changes: [{ from: open.from, to: end }, { from: Math.max(end, close.from - 1), to: close.to }] };
  }
  const first = state.doc.lineAt(from);
  const end = state.doc.lineAt(to);
  const last = to > from && to === end.from ? state.doc.lineAt(to - 1) : end;
  const indent = /^\s*/.exec(first.text)![0];
  const open = `${indent}\`\`\`\n`;
  const inside = (at: number) => Math.min(at, last.to) + open.length;
  return {
    changes: [{ from: first.from, insert: open }, { from: last.to, insert: `\n${indent}\`\`\`` }],
    selection: { anchor: inside(anchor), head: inside(head) },
  };
}

/** A divider below the caret's line. Right under text it would make a
    heading of that. */
export function addDivider(state: EditorState): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head);
  const insert = line.text.trim() ? "\n\n---\n" : "\n---\n";
  return { changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length } };
}

/** The buttons that say what the caret is in, by the names used above and
    `h1` to `h6`, with a space on both sides of each. */
export function standsIn(state: EditorState): string {
  const { from, to, head } = state.selection.main;
  const tree = syntaxTree(state);
  // What looks like a mark in code is none.
  if (codeAround(tree, from, to)) return " codeBlock ";
  const found: string[] = [];
  const { text } = state.doc.lineAt(head);
  const heading = /^ {0,3}(#{1,6})\s/.exec(text);
  if (heading) found.push(`h${heading[1].length}`);
  if (QUOTE.test(text)) found.push("quote");
  const item = itemKind(text);
  if (item) found.push(item);
  for (const kind of ["bold", "italic", "inlineCode"] as const) if (enclosing(tree, INLINE[kind].node, from, to)) found.push(kind);
  return ` ${found.join(" ")} `;
}
