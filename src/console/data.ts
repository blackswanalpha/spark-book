/* ============================================================
   sparkBook · src/console/data.ts
   The questions the console asks about a project, each with the pace at
   which its answer can change. Every view asks through these, so two views
   never ask the same thing in two ways.
   ============================================================ */
import {
  consoleActivity, consoleCommits, consoleLive, consoleRepos, consoleSession, consoleSessions, ptyUse, type SessionCard,
} from "@bridge/console";
import { mediaList } from "@bridge/library";
import { usePolled } from "./usePolled";

export const useSessions = (root: string) => usePolled(`sessions ${root}`, () => consoleSessions(root), 15_000);
export const useLive = (root: string) => usePolled(`live ${root}`, () => consoleLive(root), 3_000);
export const useShells = () => usePolled("shells", ptyUse, 3_000);
export const useRepos = (root: string) => usePolled(`repos ${root}`, () => consoleRepos(root), 10_000);
export const useActivity = (root: string) => usePolled(`activity ${root}`, () => consoleActivity(root), 60_000);
export const useMade = (root: string) => usePolled(`made ${root}`, () => mediaList(root), 20_000);

export function useCommits(repos: readonly { root: string }[] | null) {
  const roots = (repos ?? []).map((r) => r.root);
  return usePolled(roots.length ? `commits ${roots.join("\n")}` : null, () => consoleCommits(roots), 20_000);
}

/** Read through again only once the session has gone on. */
export const useSession = (card: Pick<SessionCard, "agent" | "id" | "updated">) =>
  usePolled(`session ${card.agent} ${card.id} ${card.updated}`, () => consoleSession(card.agent, card.id), 10 * 60_000);
