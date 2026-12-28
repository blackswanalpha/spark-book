/* ============================================================
   sparkBook · src/store/recents.ts
   Recently used files, newest first. The host keeps the list. This
   is the window's copy, so every list of recents follows it live.
   ============================================================ */
import { create } from "zustand";
import { recentsAdd, recentsGet } from "@bridge/commands";

export const useRecents = create<{ paths: string[] }>(() => ({ paths: [] }));

const show = (paths: unknown) => {
  if (Array.isArray(paths)) useRecents.setState({ paths });
};

export const loadRecents = () => recentsGet().then(show, () => {});

/** Put a file at the top of the list. Never rejects: a list that cannot
    be written must not fail the open or save it follows. */
export const noteRecent = (path: string) => recentsAdd(path).then(show, () => {});
