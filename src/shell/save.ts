/* ============================================================
   sparkBook · src/shell/save.ts
   Save and Save As for the document in front, with what went wrong
   said out loud. A save that works says nothing: the unsaved dot
   going away is the answer.
   ============================================================ */
import { hostErrorMessage } from "@bridge/checkpoint";
import { useDocs, type SaveResult } from "@store/documents";

function report(result: SaveResult): boolean {
  // The conflict shows as a banner over the file, with the choices on it.
  if (!result.ok && result.reason === "error") {
    window.dispatchEvent(new CustomEvent("spark:toast:error", {
      detail: { title: "Could not save", body: hostErrorMessage(result.error) },
    }));
  }
  return result.ok;
}

export async function save(id: string): Promise<boolean> {
  if (!useDocs.getState().docs[id]?.path) return saveAs(id);
  return report(await useDocs.getState().saveDocument(id));
}

/** `name` is suggested in the dialog, for a copy in another format. */
export async function saveAs(id: string, name?: string): Promise<boolean> {
  return report(await useDocs.getState().saveDocumentAs(id, { name }));
}
