/* ============================================================
   sparkBook · src/bridge/page.ts
   What the host knows about the page before this one, and where the
   errors of this one are written down (src-tauri/src/page.rs).
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./commands";

export interface PageRecovery {
  cause: "crashed" | "outOfMemory" | "frozen";
  /** It died twice in a row: the file that was in front stays closed. */
  withoutFile: boolean;
}

/** Why this page was loaded again, or null for one that was opened. Answers once. */
export async function pageRecovery(): Promise<PageRecovery | null> {
  if (!isTauri) return null;
  return invoke<PageRecovery | null>("page_recovery").catch(() => null);
}

/** One that fails on every frame must not fill the log. */
let left = 50;

/** Put an error in the app's log, which outlives the page. */
export function reportError(where: string, error: unknown, stack?: string | null) {
  if (!isTauri || left-- <= 0) return;
  const what = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  void invoke("page_error", { text: `${where}: ${what}${stack ? `\n${stack}` : ""}` }).catch(() => {});
}
