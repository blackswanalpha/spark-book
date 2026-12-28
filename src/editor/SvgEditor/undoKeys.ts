/* ============================================================
   sparkBook · src/editor/SvgEditor/undoKeys.ts
   Undo and redo keys for surfaces whose history is the document
   store's: the vector canvas and the animation builder. Neither has
   a text control of its own to answer Ctrl+Z.
   ============================================================ */
import { useEffect, type RefObject } from "react";
import { useDocs } from "@store/documents";

/** True when a key pressed on `target` belongs to that control: a form
    field, or an editable region such as a code pane. */
export function takesText(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest("input, select, textarea, [contenteditable]:not([contenteditable='false'])") !== null;
}

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y inside `root`, applied to `docId`.
 *
 * Listens on the window because the control that was just used can lose
 * focus to the body: Delete disables itself once nothing is selected, and
 * undoing that delete is the likeliest next key.
 */
export function useUndoKeys(root: RefObject<HTMLElement>, docId: string): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      const key = e.key.toLowerCase();
      const undo = key === "z" && !e.shiftKey;
      const redo = (key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey);
      if (!undo && !redo) return;
      const ours = e.target === document.body || root.current?.contains(e.target as Node);
      if (!ours || takesText(e.target)) return;
      e.preventDefault();
      if (undo) useDocs.getState().undo(docId);
      else useDocs.getState().redo(docId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root, docId]);
}
