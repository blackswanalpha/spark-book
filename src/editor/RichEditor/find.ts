/* ============================================================
   sparkBook · src/editor/RichEditor/find.ts

   Find and replace in the rich editor. The search is CodeMirror's, over
   the page as plain text with one line to a block, so the same words
   match here as in the other editors and styling inside a word does not
   hide it.
   ============================================================ */
import { Extension, type Editor } from "@tiptap/core";
import { Text } from "@codemirror/state";
import { SearchCursor } from "@codemirror/search";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Mark, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface Search { text: string; caseSensitive: boolean }
interface Match { from: number; to: number }
interface Found {
  /** Kept when the panel closes, for F3. */
  search: Search;
  open: boolean;
  /** Looked up only while the panel is open. */
  matches: Match[];
  marks: DecorationSet;
}

/** Matches that are highlighted, around the caret. A single letter has
    tens of thousands in a long file, and each is an element. */
const MARKED = 1_000;

const key = new PluginKey<Found>("sparkFind");
const NOTHING: Found = { search: { text: "", caseSensitive: false }, open: false, matches: [], marks: DecorationSet.empty };

function matchesIn(doc: PMNode, { text, caseSensitive }: Search): Match[] {
  if (!text) return [];
  const lines: string[] = [];
  const blocks: { at: number; pos: number }[] = [];
  let at = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // One character for each position, a line break in the text included.
    const line = node.textBetween(0, node.content.size, "", "\n");
    blocks.push({ at, pos: pos + 1 });
    lines.push(line);
    at += line.length + 1;
    return false;
  });
  const cursor = new SearchCursor(
    Text.of(lines.join("\n").split("\n")), text, 0, undefined, caseSensitive ? undefined : (s) => s.toLowerCase());
  const matches: Match[] = [];
  let b = 0;
  while (!cursor.next().done) {
    const { from, to } = cursor.value;
    while (b + 1 < blocks.length && blocks[b + 1].at <= from) b++;
    const shift = blocks[b].pos - blocks[b].at;
    matches.push({ from: from + shift, to: to + shift });
  }
  return matches;
}

function mark(doc: PMNode, matches: Match[], { from, to }: Match): DecorationSet {
  const after = matches.findIndex((m) => m.from >= from);
  const first = Math.max(0, (after < 0 ? matches.length : after) - MARKED / 2);
  return DecorationSet.create(doc, matches.slice(first, first + MARKED).map((m) => Decoration.inline(m.from, m.to, {
    class: m.from === from && m.to === to ? "cm-searchMatch cm-searchMatch-selected" : "cm-searchMatch",
  })));
}

export const Find = Extension.create({
  name: "sparkFind",
  addProseMirrorPlugins: () => [new Plugin<Found>({
    key,
    state: {
      init: () => NOTHING,
      apply(tr, was) {
        const asked = tr.getMeta(key) as Pick<Found, "search" | "open"> | undefined;
        const { search, open } = asked ?? was;
        if (!open) return asked ? { ...NOTHING, search } : was;
        if (!asked && !tr.docChanged && !tr.selectionSet) return was;
        const matches = asked || tr.docChanged ? matchesIn(tr.doc, search) : was.matches;
        return { search, open, matches, marks: mark(tr.doc, matches, tr.selection) };
      },
    },
    props: { decorations: (state) => key.getState(state)!.marks },
  })],
});

const found = (editor: Editor) => key.getState(editor.state)!;

export const lastSearch = (editor: Editor): Search => found(editor).search;

/** What the panel searches for. `open` is false once it has closed. */
export function setSearch(editor: Editor, search: Search, open: boolean): void {
  editor.view.dispatch(editor.state.tr.setMeta(key, { search, open }));
}

/** Selected text short enough to be meant as a search. */
export function selectedText(editor: Editor): string {
  const { selection, doc } = editor.state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to) || selection.to - selection.from > 100) return "";
  return doc.textBetween(selection.from, selection.to, "", " ");
}

const allMatches = (editor: Editor) => {
  const { open, matches, search } = found(editor);
  return open ? matches : matchesIn(editor.state.doc, search);
};

function select(editor: Editor, match: Match | undefined): boolean {
  if (!match) return false;
  const { view, state } = editor;
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, match.from, match.to)));
  // The editor scrolls to a selection only while it has the focus.
  const { node } = view.domAtPos(match.from);
  (view.dom.querySelector(".cm-searchMatch-selected") ?? (node instanceof Element ? node : node.parentElement))
    ?.scrollIntoView({ block: "nearest" });
  return true;
}

/** Selects the next match, or the one before, going around the ends. */
export function findStep(editor: Editor, way: "next" | "previous"): boolean {
  const matches = allMatches(editor);
  const { from, to } = editor.state.selection;
  if (way === "next") return select(editor, matches.find((m) => m.from >= to) ?? matches[0]);
  let before = matches[matches.length - 1];
  for (const m of matches) {
    if (m.to > from) break;
    before = m;
  }
  return select(editor, before);
}

/** Puts `text` in place of a match, in the style of its first letter. */
function put(tr: Transform, { from, to }: Match, text: string): void {
  if (!text) { tr.delete(from, to); return; }
  const marks = tr.doc.resolve(from).marksAcross(tr.doc.resolve(to)) ?? Mark.none;
  tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks));
}

/** Replaces the selected match and goes to the next one. With no match
    selected it only goes to one, so what is replaced has been seen. False
    when there was nothing to do. */
export function replaceStep(editor: Editor, text: string): boolean {
  const { from, to } = editor.state.selection;
  const replaces = allMatches(editor).some((m) => m.from === from && m.to === to);
  if (replaces) {
    const tr = closeHistory(editor.state.tr);
    put(tr, { from, to }, text);
    tr.setSelection(TextSelection.create(tr.doc, from + text.length));
    editor.view.dispatch(tr.setMeta("preventAutolink", true));
  }
  return findStep(editor, "next") || replaces;
}

export function replaceEvery(editor: Editor, text: string): boolean {
  const { doc, tr } = editor.state;
  const matches = allMatches(editor);
  if (!matches.length) return false;
  // One step for the whole page: thousands of them take seconds to undo.
  // Each block is changed on its own first, since every change copies the
  // list of blocks around it.
  let m = 0;
  const changed = (node: PMNode, pos: number): PMNode => {
    const end = pos + node.nodeSize;
    if (m >= matches.length || matches[m].from >= end) return node;
    if (!node.isTextblock) {
      const children: PMNode[] = [];
      node.forEach((child, offset) => children.push(changed(child, pos + 1 + offset)));
      return node.copy(Fragment.fromArray(children));
    }
    const mine: Match[] = [];
    for (; m < matches.length && matches[m].from < end; m++) mine.push({ from: matches[m].from - pos, to: matches[m].to - pos });
    // As the only block of a page, its first position is also 0.
    const alone = new Transform(doc.type.create(null, node));
    for (const match of mine.reverse()) put(alone, match, text);
    return alone.doc.child(0);
  };
  const caret = editor.state.selection.from;
  const next = changed(doc, -1);
  closeHistory(tr).replaceWith(0, doc.content.size, next.content);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size))));
  editor.view.dispatch(tr.setMeta("preventAutolink", true));
  return true;
}
