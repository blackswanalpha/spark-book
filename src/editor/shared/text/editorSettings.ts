/* ============================================================
   sparkBook · src/editor/shared/text/editorSettings.ts

   Settings → Editor, for any CodeMirror surface: font size, tab size,
   line numbers and word wrap. One extension, which follows the settings
   while the view is open. They sit in a compartment, so a change
   reconfigures the running view instead of rebuilding it and losing
   history and cursor.
   ============================================================ */
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, lineNumbers } from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import { create } from "zustand";
import { useSettings } from "@store/settings";

const compartment = new Compartment();

/** Documents whose word wrap was toggled away from the setting. */
const useWrapByDoc = create<Record<string, boolean | undefined>>()(() => ({}));

function wraps(docId: string): boolean {
  return useWrapByDoc.getState()[docId] ?? useSettings.getState().settings.editor.wordWrap;
}

/** Whether the lines of this document wrap, for the button that says so. */
export function useWordWrap(docId: string): boolean {
  const toggled = useWrapByDoc((s) => s[docId]);
  const setting = useSettings((s) => s.settings.editor.wordWrap);
  return toggled ?? setting;
}

/* On the scroller, which the text and the line numbers inherit it from.
   Three classes deep, because editor.css sizes the scroller with two. */
function typeTheme(fontSize: number): Extension {
  return EditorView.theme({ "&.cm-editor .cm-scroller": { fontSize: `${fontSize}px` } });
}

function configured(docId: string): Extension {
  const { fontSize, tabSize, lineNumbers: numbered } = useSettings.getState().settings.editor;
  return [
    numbered ? lineNumbers() : [],
    typeTheme(fontSize),
    EditorState.tabSize.of(tabSize),
    indentUnit.of(" ".repeat(tabSize)),
    wraps(docId) ? EditorView.lineWrapping : [],
  ];
}

const reconfigure = (view: EditorView, docId: string) =>
  view.dispatch({ effects: compartment.reconfigure(configured(docId)) });

/** Put this first: the line-number gutter goes left of any later one. */
export function editorSettings(docId: string): Extension {
  return [
    compartment.of(configured(docId)),
    ViewPlugin.define((view) => ({
      destroy: useSettings.subscribe((s, before) => {
        if (s.settings.editor !== before.settings.editor) reconfigure(view, docId);
      }),
    })),
  ];
}

/** View → Toggle Word Wrap, for this document only. */
export function toggleWordWrap(view: EditorView, docId: string): void {
  useWrapByDoc.setState({ [docId]: !wraps(docId) });
  reconfigure(view, docId);
}
