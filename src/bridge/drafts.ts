/* ============================================================
   sparkBook · src/bridge/drafts.ts
   Where unsaved text waits in case the app does not get to ask about
   it. Files of their own in the desktop app (src-tauri/src/drafts.rs),
   localStorage in a browser.
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./commands";

const KEY = "spark.draft.";

export async function draftSave(id: string, contents: string): Promise<void> {
  if (isTauri) await invoke("draft_save", { id, contents });
  else localStorage.setItem(KEY + id, contents);
}

export async function draftRemove(id: string): Promise<void> {
  if (isTauri) await invoke("draft_remove", { id });
  else localStorage.removeItem(KEY + id);
}

/** Every draft the last run left. */
export async function draftsLoad(): Promise<string[]> {
  if (isTauri) return invoke<string[]>("drafts_load");
  return Object.keys(localStorage).filter((k) => k.startsWith(KEY)).sort().map((k) => localStorage.getItem(k) as string);
}
