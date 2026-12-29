/* ============================================================
   sparkBook · src/editor/SvgEditor/undoKeys.ts
   Undo and redo keys for surfaces whose history is the document
   store's: the vector canvas and the animation builder. Neither has
   a text control of its own to answer Ctrl+Z.
   ============================================================ */
import { useEffect, useRef, type RefObject } from "react";
import { useDocs } from "@store/documents";

/** True when a key pressed on `target` belongs to that control: a form
    field, or an editable region such as a code pane. */
export function takesText(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest("input, select, textarea, [contenteditable]:not([contenteditable='false'])") !== null;
}

/** True when Ctrl+Z on `target` is for what was typed there. A slider, a tick
    box and a colour take keys too, but have nothing of their own to undo. */
export function undoesItself(target: EventTarget | null): boolean {
  return takesText(target)
    && !(target as Element).matches("select, input:is([type=range], [type=checkbox], [type=radio], [type=color])");
}

export type UndoWay = "undo" | "redo";

/** The way a key press goes through the history. Null for any other key. */
export function undoWay(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): UndoWay | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && !e.shiftKey ? "redo" : null;
}

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y inside `root`, applied to `docId`, or
 * handed to `go` by a surface that has more to do.
 *
 * Listens on the window because the control that was just used can lose
 * focus to the body: Delete disables itself once nothing is selected, and
 * undoing that delete is the likeliest next key.
 */
export function useUndoKeys(root: RefObject<HTMLElement>, docId: string, go?: (way: UndoWay) => void): void {
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const way = undoWay(e);
      if (!way || e.defaultPrevented) return;
      const ours = e.target === document.body || root.current?.contains(e.target as Node);
      if (!ours || undoesItself(e.target)) return;
      e.preventDefault();
      if (latest.current) latest.current(way);
      else useDocs.getState()[way](docId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root, docId]);
}
