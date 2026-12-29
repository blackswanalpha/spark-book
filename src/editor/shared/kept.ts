/* ============================================================
   sparkBook · src/editor/shared/kept.ts
   Where the user was in a document: the shot, the page, the zoom.

   A surface unmounts whenever its tab is not in front, so none of this
   can live in the component. It is kept by document id, in memory, for
   as long as the document is open.
   ============================================================ */
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useDocs } from "@store/documents";

const kept = new Map<string, Map<string, unknown>>();

export function recall<T>(docId: string, key: string): T | undefined {
  return kept.get(docId)?.get(key) as T | undefined;
}

export function keep(docId: string, key: string, value: unknown): void {
  let own = kept.get(docId);
  if (!own) {
    const { docs } = useDocs.getState();
    for (const id of [...kept.keys()]) if (!docs[id]) kept.delete(id);
    kept.set(docId, own = new Map());
  }
  own.set(key, value);
}

/** `useState` for a value that must still be there when the tab comes back. */
export function useKept<T>(docId: string, key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (kept.get(docId)?.has(key) ? recall<T>(docId, key) as T : initial));
  useEffect(() => keep(docId, key, value), [docId, key, value]);
  return [value, setValue];
}
