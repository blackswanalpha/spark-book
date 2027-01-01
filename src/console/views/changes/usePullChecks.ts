/* ============================================================
   sparkBook · src/console/views/changes/usePullChecks.ts
   What GitHub said about pull requests, by repository. It is asked only
   when the user says so. The answer outlives the view.
   ============================================================ */
import { create } from "zustand";
import { hostErrorMessage } from "@bridge/checkpoint";
import { consolePulls, type Pull } from "@bridge/console";

export interface Checked {
  /** Null until there was an answer. A check that fails leaves it as it was. */
  pulls: Pull[] | null;
  /** Epoch ms of that answer. */
  at: number;
  busy: boolean;
  error: string | null;
}
interface PullChecks {
  /** By the root of the repository. */
  repos: Record<string, Checked>;
  check: (repo: string) => Promise<void>;
}

export const UNASKED: Checked = { pulls: null, at: 0, busy: false, error: null };

export const usePullChecks = create<PullChecks>((set, get) => ({
  repos: {},
  check: async (repo) => {
    const put = (to: Partial<Checked>) => set((s) => ({ repos: { ...s.repos, [repo]: { ...(s.repos[repo] ?? UNASKED), ...to } } }));
    if (get().repos[repo]?.busy) return;
    put({ busy: true });
    try {
      put({ pulls: await consolePulls(repo), at: Date.now(), busy: false, error: null });
    } catch (e) {
      put({ busy: false, error: hostErrorMessage(e) });
    }
  },
}));
