/* ============================================================
   sparkBook · src/console/views/changes/words.ts
   How a repository stands, in words, and which session belongs where.
   ============================================================ */
import type { ChangeKind, Pull, PullLink, Repo, SessionCard, Worktree } from "@bridge/console";
import { isUnder } from "@store/explorer";
import { age, plural } from "@studio/director/words";
import { pullsOf, type Found } from "../artifacts/items";

/** The letters git itself uses, and what they mean. */
export const CHANGES: Record<ChangeKind, { letter: string; name: string }> = {
  added: { letter: "A", name: "Added" },
  changed: { letter: "M", name: "Changed" },
  deleted: { letter: "D", name: "Deleted" },
  renamed: { letter: "R", name: "Renamed" },
  untracked: { letter: "U", name: "New, not tracked" },
  conflict: { letter: "C", name: "In conflict" },
};

/** What there is to push and to pull. */
export function standing({ branch, upstream, ahead, behind, web }: Repo): string {
  if (branch === null) return "Not on a branch";
  if (upstream === null) return web ? "Not pushed yet" : "Only on this computer";
  if (!ahead && !behind) return "Nothing to push or pull";
  if (!behind) return `${plural(ahead, "commit")} to push`;
  return ahead ? `${ahead} to push and ${behind} to pull` : `${plural(behind, "commit")} to pull`;
}

export const uncommitted = ({ changed }: Worktree) => (changed === null ? "Not looked at" : changed ? `${changed} not committed` : "Clean");

/** The latest session that ran in `folder`. A worktree is often inside the
    checkout it comes from, so a session belongs to the innermost of `folders`. */
export function lastIn(folder: string, folders: readonly string[], cards: readonly SessionCard[]): SessionCard | null {
  return cards.find((c) => isUnder(c.cwd, folder) && !folders.some((f) => f.length > folder.length && isUnder(c.cwd, f))) ?? null;
}

export interface KnownPull extends PullLink { session: SessionCard }

/** Those that sessions linked, for the repository at `web`. Null is any. */
export function knownPulls(cards: readonly SessionCard[], found: ReadonlyMap<string, Found>, web: string | null): KnownPull[] {
  const pulls = new Map<string, KnownPull>();
  for (const session of cards) {
    for (const p of pullsOf(session, found)) {
      if (!pulls.has(p.url) && (web === null || p.url.startsWith(`${web}/`))) pulls.set(p.url, { ...p, session });
    }
  }
  return [...pulls.values()];
}

export function checked(at: number, now: number): string {
  const since = age(at, now);
  // After a week it is a date.
  return since === "now" ? "Checked now" : /^\d+[mhd]$/.test(since) ? `Checked ${since} ago` : `Checked ${since}`;
}

export const STATES: Record<Pull["state"], string> = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };
export const CHECKS: Record<Pull["checks"], string | null> = { passing: "Checks pass", failing: "Checks fail", running: "Checks running", none: null };
