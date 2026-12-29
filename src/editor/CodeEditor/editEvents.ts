/* ============================================================
   sparkBook · src/editor/CodeEditor/editEvents.ts
   Edit → Find / Replace and the Selection menu, with the keys the
   menu shows for them, shared by the CodeMirror surfaces (code,
   markdown and the HTML source). Only the active document's surface
   is mounted, so a window listener already reaches the right view.
   ============================================================ */
import { type Command, drawSelection, dropCursor, type EditorView, type KeyBinding, type Panel } from "@codemirror/view";
import { EditorState, type Extension, type StateCommand } from "@codemirror/state";
import { selectAll, copyLineUp, copyLineDown, moveLineUp, moveLineDown } from "@codemirror/commands";
import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext,
  search, searchKeymap, SearchQuery, selectMatches, setSearchQuery,
} from "@codemirror/search";
import { findPanel, type FindPanel } from "@editor/shared/text/findPanel";
import { play } from "./play";

/** The panel each view opened last. */
const panels = new WeakMap<EditorView, FindPanel>();

function createPanel(view: EditorView): Panel {
  /** Shakes the field when there is no match, or it cannot be read. */
  const seek = (command: Command) => () => {
    const found = getSearchQuery(view.state).valid && command(view);
    if (!found) play(panel.dom.querySelector<HTMLElement>("[name=search]")!, "is-nudged");
    return found;
  };
  const selectEvery = seek(selectMatches);
  const panel = findPanel({
    // Literal, or a "\n" in the code that is looked for stands for a new line.
    find: (query) => view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ ...query, literal: !query.regexp })) }),
    next: seek(findNext),
    previous: seek(findPrevious),
    // What is typed next replaces them all.
    selectAll: () => { if (selectEvery()) view.focus(); },
    replace: seek(replaceNext),
    replaceAll: seek(replaceAll),
    close: () => closeSearchPanel(view),
    patterns: true,
  }, getSearchQuery(view.state));
  panels.set(view, panel);
  return {
    dom: panel.dom,
    mount: () => panel.focus("search"),
    update(u) {
      if (u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))) panel.show(getSearchQuery(u.state));
    },
  };
}

/** The app's find panel in place of CodeMirror's. Goes with `findKeymap`.
    Its Select all, and Ctrl+D, select in several places at once. The
    browser shows only one of them, so CodeMirror draws them all, and the
    caret that shows where dragged text will land. */
export const findPanels: Extension = [
  search({ createPanel, literal: true }),
  EditorState.allowMultipleSelections.of(true),
  drawSelection(),
  dropCursor(),
];

/* Find and Replace share CodeMirror's single search panel; Replace
   only asks for the panel's other field. */
function openReplace(v: EditorView): boolean {
  openSearchPanel(v);
  panels.get(v)?.focus("replace");
  return true;
}

/** CodeMirror's search keys, plus Replace, which it has no key for. */
export const findKeymap: KeyBinding[] = [
  { key: "Mod-h", run: openReplace, scope: "editor search-panel" },
  ...searchKeymap,
];

const SELECTION_COMMANDS: Record<string, StateCommand> = {
  "spark:selection:selectAll": selectAll,
  "spark:selection:copyLineUp": copyLineUp,
  "spark:selection:copyLineDown": copyLineDown,
  "spark:selection:moveLineUp": moveLineUp,
  "spark:selection:moveLineDown": moveLineDown,
};

/** Wire the edit/selection events to whatever view `getView` returns
    at the time; returns the cleanup for a React effect. */
export function bindEditEvents(getView: () => EditorView | null): () => void {
  const handlers: Array<[string, () => void]> = [
    ["spark:edit:find", () => { const v = getView(); if (v) openSearchPanel(v); }],
    ["spark:edit:replace", () => { const v = getView(); if (v) openReplace(v); }],
    ...Object.entries(SELECTION_COMMANDS).map(([name, cmd]): [string, () => void] => [
      name,
      () => {
        const v = getView();
        if (!v) return;
        // Menu clicks leave focus on the menu; hand it back first so the
        // selection the command produces is visible.
        v.focus();
        cmd(v);
      },
    ]),
  ];
  for (const [name, fn] of handlers) window.addEventListener(name, fn);
  return () => {
    for (const [name, fn] of handlers) window.removeEventListener(name, fn);
  };
}
