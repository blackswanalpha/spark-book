/* ============================================================
   sparkBook · src/ui/useFocusReturn.ts

   Gives the keyboard back when a dialog closes.

   Radix returns focus to the dialog's Trigger. Ours have none, they are
   opened by commands and shortcuts, so focus fell to the page body and
   the next key went nowhere.
   ============================================================ */
import { useCallback, useLayoutEffect, useRef } from "react";
import { EditorView } from "@codemirror/view";

/* Surfaces that take the keyboard for a moment and then go away. */
export const BORROWERS = '[role="menu"], [role="menubar"], [role="dialog"]';

/** Where the keyboard last was outside of any menu or dialog. */
let home: Element | null = null;
document.addEventListener("focusin", (e) => {
  if (e.target instanceof Element && !e.target.closest(BORROWERS)) home = e.target;
});

/** A browser puts the caret at the top of a text it focuses. CodeMirror's own
    `focus` puts its selection back in the same step, before it can take the
    caret up there for a new one. */
export function giveKeyboard(el: HTMLElement) {
  const view = EditorView.findFromDOM(el);
  if (view?.contentDOM === el) view.focus();
  else el.focus({ preventScroll: true });
}

/**
 * The `onCloseAutoFocus` handler for a dialog's content.
 *
 * Focus goes to whatever had it when `open` turned true. A dialog opened
 * from a menu or from another dialog finds that gone by the time it closes
 * and returns to where the keyboard was before those. Focus that is
 * already somewhere else was put there on purpose and stays.
 */
export function useFocusReturn(open: boolean): () => void {
  const from = useRef<(Element | null)[]>([]);

  // Radix mounts the content one render after `open`, so this still runs
  // before an autofocused field inside the dialog takes the keyboard.
  useLayoutEffect(() => {
    if (open) from.current = [document.activeElement, home];
  }, [open]);

  return useCallback(() => {
    if (document.activeElement !== document.body) return;
    const back = from.current.find((el) => el !== document.body && el?.isConnected);
    if (back instanceof HTMLElement) giveKeyboard(back);
  }, []);
}
