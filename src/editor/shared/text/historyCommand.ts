/* ============================================================
   sparkBook · src/editor/shared/text/historyCommand.ts

   Edit > Undo and Redo, for the surface that shows the document. The
   store keeps a history of its own, which records an undo as one more
   edit. Run from there, the menu brought back what Ctrl+Z had just
   removed.
   ============================================================ */

/**
 * Calls `run` for the menu's commands on document `docId`. It returns
 * whether it took the command. One that is not taken goes to the store.
 */
export function onHistoryCommand(docId: string, run: (what: "undo" | "redo") => boolean): () => void {
  const listeners = (["undo", "redo"] as const).map((what) => {
    const name = `spark:surface:${what}`;
    const listener = (e: Event) => {
      if ((e as CustomEvent<{ docId?: string }>).detail?.docId === docId && run(what)) e.preventDefault();
    };
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  });
  return () => listeners.forEach((stop) => stop());
}
