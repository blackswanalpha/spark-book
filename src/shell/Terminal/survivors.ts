/* ============================================================
   sparkBook · src/shell/Terminal/survivors.ts

   Shells run in the host, so they outlive a page that dies or is loaded
   again. They are listed once, before this page starts any of its own,
   and each is taken over by the tab that had it.
   ============================================================ */
import { ptyKill, ptyList, type PtySessionInfo } from "@bridge/pty";

const waiting = new Map<string, PtySessionInfo>();

export async function findSurvivors(): Promise<void> {
  waiting.clear();
  for (const s of await ptyList().catch(() => [])) waiting.set(s.id, s);
}

/** The shell `id` if it is still running and nobody has it. It is yours then. */
export function takeSurvivor(id: string | undefined): string | undefined {
  return id && waiting.delete(id) ? id : undefined;
}

/** Take every shell that none of the tabs `named` will come for. */
export function takeUnnamed(named: Iterable<string | undefined>): PtySessionInfo[] {
  const spoken = new Set(named);
  const rest = [...waiting.values()].filter((s) => !spoken.has(s.id));
  for (const s of rest) waiting.delete(s.id);
  return rest;
}

/** End the shells of tabs that will not be opened again. */
export function endSurvivors(ids: Iterable<string | undefined>): void {
  for (const id of ids) if (takeSurvivor(id)) void ptyKill(id as string).catch(() => {});
}
