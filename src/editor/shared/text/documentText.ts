/* ============================================================
   sparkBook · src/editor/shared/text/documentText.ts

   Ties a CodeMirror view to its document in the store: edits go to the
   store, changes made in the store (Revert File) come to the view, the
   Edit menu's Undo and Redo use the view's own history, and that history
   outlives the view.

   Only the active tab's surface is mounted, so switching tabs, modes or
   projects destroys the view. Its undo history is parked here until the
   document is shown again, by whichever surface shows it.
   ============================================================ */
import { Annotation, EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { history, historyField, isolateHistory, redo, undo } from "@codemirror/commands";
import { useDocs } from "@store/documents";
import { applyToRaw, lineBreakOf, toEditorText } from "./lineEndings";
import { onHistoryCommand } from "./historyCommand";

interface Parked {
  /** The document's text when its view went away. */
  raw: string;
  /** The value of `historyField`, whose type CodeMirror does not export. */
  history: unknown;
  eol: string;
}

const parked = new Map<string, Parked>();
useDocs.subscribe((s) => {
  for (const id of parked.keys()) if (!s.docs[id]) parked.delete(id);
});

const fromStore = Annotation.define<boolean>();
/** On a change that came from the store: not to be written back, and a
    step of its own to undo. */
const adopted = () => [fromStore.of(true), isolateHistory.of("full")];

/** The undo history of a parked document that now says `text`. Text that
    changed meanwhile, as another program does to a file in a background
    tab, is one more step in it. */
function unpark(kept: Parked, text: string): unknown {
  const was = toEditorText(kept.raw);
  if (was === text) return kept.history;
  const state = EditorState.create({ doc: was, extensions: [history(), historyField.init(() => kept.history)] });
  return state.update({ changes: { from: 0, to: was.length, insert: text }, annotations: adopted() }).state.field(historyField);
}

/** What a view on document `docId` starts with. Includes `history()`. */
export function documentText(docId: string): { doc: string; extensions: Extension } {
  let raw = useDocs.getState().docs[docId]?.raw ?? "";
  const kept = parked.get(docId);
  // Held beside the text, which has no line break left to read once the
  // user deletes the last one.
  let eol = lineBreakOf(raw) ?? kept?.eol ?? "\n";

  const adopt = (view: EditorView, next: string | undefined) => {
    if (next === undefined || next === raw) return;
    raw = next;
    eol = lineBreakOf(raw) ?? eol;
    const text = toEditorText(raw);
    if (text === view.state.doc.toString()) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: Math.min(view.state.selection.main.anchor, text.length) },
      annotations: adopted(),
    });
  };

  const doc = toEditorText(raw);
  const extensions = [
    history(),
    kept ? historyField.init(() => unpark(kept, doc)) : [],
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || u.transactions.some((tr) => tr.annotation(fromStore))) return;
      raw = applyToRaw(raw, u.changes, eol);
      useDocs.getState().setRaw(docId, raw);
    }),
    ViewPlugin.define((view) => {
      const unsubscribe = useDocs.subscribe((s) => adopt(view, s.docs[docId]?.raw));
      const stopHistory = onHistoryCommand(docId, (what) => {
        (what === "undo" ? undo : redo)(view);
        return true;
      });
      return {
        destroy() {
          unsubscribe();
          stopHistory();
          // A closed document leaves the store before its surface unmounts.
          if (!useDocs.getState().docs[docId]) return;
          parked.set(docId, { raw, eol, history: view.state.field(historyField) });
        },
      };
    }),
  ];
  return { doc, extensions };
}
