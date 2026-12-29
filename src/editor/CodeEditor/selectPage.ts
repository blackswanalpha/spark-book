/* ============================================================
   sparkBook · src/editor/CodeEditor/selectPage.ts

   Select All on text that is only shown: the Markdown preview, and a
   rich page that is read-only. With nothing there to type in, the
   browser takes the whole window, tabs and all.
   ============================================================ */
import { isMac } from "@shell/shortcuts";

/** Selects the text of `page` alone. */
export function selectPage(page: Element): void {
  getSelection()?.selectAllChildren(page);
}

const TYPED_IN = 'textarea, input:not([type="checkbox"]), [contenteditable="true"]';

/** Has Ctrl+A select `page` while the focus, or without one the last click,
    is in `area`. Returns a teardown. */
export function selectsPage(area: Element, page: Element): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.shiftKey || e.altKey || !(isMac ? e.metaKey : e.ctrlKey) || e.key.toLowerCase() !== "a") return;
    const has = document.activeElement;
    const at = has && has !== document.body ? has : getSelection()?.anchorNode;
    if (!at || !area.contains(at) || has?.matches(TYPED_IN)) return;
    e.preventDefault();
    selectPage(page);
  };
  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}
