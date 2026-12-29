/* ============================================================
   sparkBook · src/editor/CodeEditor/editEvents.ts
   Edit → Find / Replace and the Selection menu, with the keys the
   menu shows for them, shared by the CodeMirror surfaces (code,
   markdown and the HTML source). Only the active document's surface
   is mounted, so a window listener already reaches the right view.
   ============================================================ */
import { drawSelection, type EditorView, type KeyBinding, type Panel } from "@codemirror/view";
import { EditorState, type Extension, type StateCommand } from "@codemirror/state";
import { selectAll, copyLineUp, copyLineDown, moveLineUp, moveLineDown } from "@codemirror/commands";
import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext,
  search, searchKeymap, SearchQuery, selectMatches, setSearchQuery,
} from "@codemirror/search";
import { findPanel, type FindPanel } from "@editor/shared/text/findPanel";

/** The panel each view opened last. */
const panels = new WeakMap<EditorView, FindPanel>();

function createPanel(view: EditorView): Panel {
  const panel = findPanel({
    find: (query) => view.dispatch({ effects: setSearchQuery.of(new SearchQuery(query)) }),
    next: () => findNext(view),
    previous: () => findPrevious(view),
    // What is typed next replaces them all.
    selectAll: () => { if (selectMatches(view)) view.focus(); },
    replace: () => replaceNext(view),
    replaceAll: () => replaceAll(view),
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
    browser shows only one of them, so CodeMirror draws them all. */
export const findPanels: Extension = [
  search({ createPanel }),
  EditorState.allowMultipleSelections.of(true),
  drawSelection(),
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
