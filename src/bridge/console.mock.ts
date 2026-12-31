/* sparkBook · src/bridge/console.mock.ts · what a browser tab shows in the console: a made-up project. */
import type {
  Commit, DayCount, Hit, LiveAgent, Pull, Repo, SessionCard, SessionDetail,
} from "./console";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const start = Date.now();
const web = "https://github.com/northlight/field-guide";

function sessions(root: string): SessionCard[] {
  const card = (c: Partial<SessionCard> & Pick<SessionCard, "id" | "title" | "updated">): SessionCard => ({
    agent: "claude", cwd: root, lastPrompt: null, recap: null, branch: "main", started: c.updated - HOUR,
    prompts: 4, pulls: [], cost: null, bytes: 420_000, ...c,
  });
  return [
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a01", title: "Rework the species index", updated: start - 20_000, started: start - 48 * MIN, branch: "feature/species-index", lastPrompt: "sort it by family first, then by common name", prompts: 9, cost: 3.42, bytes: 2_310_000 }),
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a02", title: "Captions for the tide pool film", updated: start - 6 * MIN, started: start - 2 * HOUR, branch: "main", lastPrompt: "use the Kenyan English names where there are two", prompts: 5, cost: 1.18 }),
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a03", title: "Fix the map that jumps on zoom", updated: start - 3 * HOUR, branch: "fix/map-zoom", lastPrompt: "open the pull request", recap: "The jump came from two listeners on one gesture. It is fixed and has a test. The pull request is open and waits for a review.", prompts: 7, cost: 2.05, pulls: [{ number: 41, url: `${web}/pull/41`, repo: "northlight/field-guide" }] }),
    card({ agent: "codex", id: "019b6d10-77aa-7c02-8f10-51f0a1c0d104", title: "Compare the three tile providers", updated: start - 5 * HOUR, branch: null, lastPrompt: "which of them allows offline copies?", prompts: 3 }),
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a05", title: "Print layout for the pocket edition", updated: start - 27 * HOUR, branch: "feature/pocket-edition", lastPrompt: "the plates need to start on a right-hand page", recap: "The pocket edition prints at A6 with plates on right-hand pages. Bleed on the cover is still open.", prompts: 14, cost: 6.91, bytes: 8_100_000 }),
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a06", title: "Import the 2025 sighting sheets", updated: start - 30 * HOUR, lastPrompt: "skip the rows without a date and list them for me", prompts: 6, cost: 0.74 }),
    card({ agent: "codex", id: "019b6d10-77aa-7c02-8f10-51f0a1c0d107", title: "Faster search on the phone", updated: start - 3 * DAY, branch: null, lastPrompt: "measure it on the slow profile again", prompts: 8 }),
    card({ id: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a08", title: "First draft of the landing page", updated: start - 9 * DAY, cwd: `${root}/site`, branch: "main", lastPrompt: "shorter, and lead with the photographs", prompts: 11, cost: 4.37, pulls: [{ number: 36, url: `${web}/pull/36`, repo: "northlight/field-guide" }] }),
  ];
}

const live = (root: string): LiveAgent[] => [
  { agent: "claude", session: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a01", pid: 41201, cwd: root, name: "species index", status: "busy", since: start - 4 * MIN, terminal: null, attended: true },
  { agent: "claude", session: "5b0e7a52-3c1f-4d0e-9a53-0c7a1f7f2a02", pid: 41377, cwd: root, name: null, status: "waiting", since: start - 6 * MIN, terminal: null, attended: true },
];

function detail(id: string): SessionDetail {
  const card = sessions("/demo").find((c) => c.id === id);
  if (!card) return { prompts: [], recaps: [], files: [], links: [], pulls: [], models: [], commands: 0, worked: 0, cost: null, tokens: null, truncated: false };
  return {
    prompts: [
      { at: card.started, text: `${card.title}. Read how it works today before you change anything.` },
      { at: card.started + 11 * MIN, text: "That reads well. Keep the old addresses working, there are links to them in the printed edition." },
      { at: card.updated - 9 * MIN, text: card.lastPrompt ?? "Go on." },
    ],
    recaps: card.recap ? [{ at: card.updated, text: card.recap }] : [],
    files: [{ path: `${card.cwd}/index.html`, edits: 6 }, { path: `${card.cwd}/notes/species.md`, edits: 2 }],
    links: card.cost && card.cost > 2 ? [{ url: "https://claude.ai/artifact/7c1e2f8a", title: "Species index, two layouts side by side" }] : [],
    pulls: card.pulls, models: card.agent === "codex" ? ["gpt-5.2-codex"] : ["claude-opus-5-6"],
    commands: 38, worked: 21 * MIN, cost: card.cost,
    tokens: { input: 48_200, output: 31_900, cached: 2_140_000 }, truncated: false,
  };
}

function search(root: string, query: string): { hits: Hit[]; truncated: boolean } {
  const q = query.toLowerCase();
  const hits = sessions(root).flatMap((c): Hit[] => {
    const said = [...detail(c.id).prompts.map((p) => p.text), c.recap].find((t) => t?.toLowerCase().includes(q));
    return said ? [{ agent: c.agent, id: c.id, at: c.updated, who: said === c.recap ? "agent" : "you", text: said }] : [];
  });
  return { hits, truncated: false };
}

function activity(): DayCount[] {
  const days: DayCount[] = [];
  for (let back = 80; back >= 0; back--) {
    const d = new Date(start - back * DAY);
    // Fewer at the weekend, and some days with none.
    const prompts = d.getDay() % 6 === 0 ? (back % 4 ? 0 : 6) : (back * 7) % 11 === 0 ? 0 : 4 + ((back * 13) % 29);
    if (prompts) days.push({ day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, prompts });
  }
  return days;
}

const repos = (root: string): Repo[] => [{
  root, name: "field-guide", branch: "feature/species-index", upstream: "origin/feature/species-index", ahead: 2, behind: 0, total: 5, web,
  changed: [
    { path: `${root}/index.html`, kind: "changed", staged: true },
    { path: `${root}/notes/species.md`, kind: "changed", staged: false },
    { path: `${root}/notes/families.md`, kind: "added", staged: true },
    { path: `${root}/old/index-2023.html`, kind: "deleted", staged: false },
    { path: `${root}/plates/heron.png`, kind: "untracked", staged: false },
  ],
  worktrees: [
    { path: `${root}/.worktrees/map-zoom`, branch: "fix/map-zoom", changed: 0 },
    { path: `${root}/.worktrees/pocket`, branch: "feature/pocket-edition", changed: 12 },
  ],
}];

const commits = (repo: string): Commit[] => ([
  [40 * MIN, "8c1f0a2", "Sort the species index by family", ["feature/species-index"]],
  [2 * HOUR, "e41b7d9", "Read families from the notes", []],
  [3 * HOUR, "0b7ce55", "Stop the map from jumping on zoom", ["fix/map-zoom"]],
  [26 * HOUR, "77ad3f1", "Start plates on a right-hand page", ["feature/pocket-edition"]],
  [4 * DAY, "c9034be", "Release 1.4", ["main", "v1.4.0"]],
] as const).map(([ago, hash, subject, refs]) => ({ repo, hash, subject, author: "Wanjiru Ndegwa", at: start - ago, refs: [...refs] }));

const pulls: Pull[] = [
  { number: 41, title: "Stop the map from jumping on zoom", url: `${web}/pull/41`, state: "open", branch: "fix/map-zoom", updated: start - 2 * HOUR, checks: "passing" },
  { number: 40, title: "Pocket edition", url: `${web}/pull/40`, state: "draft", branch: "feature/pocket-edition", updated: start - 26 * HOUR, checks: "failing" },
  { number: 36, title: "Landing page", url: `${web}/pull/36`, state: "merged", branch: "site/landing", updated: start - 8 * DAY, checks: "passing" },
];

export function answer<T>(cmd: string, args: Record<string, unknown>): T {
  const root = typeof args.root === "string" ? args.root.replace(/\/$/, "") : "";
  const answers: Record<string, () => unknown> = {
    console_sessions: () => sessions(root),
    console_session: () => detail(String(args.id)),
    console_search: () => search(root, String(args.query)),
    console_activity: activity,
    console_live: () => live(root),
    console_repos: () => repos(root),
    console_commits: () => (args.repos as string[]).flatMap(commits),
    console_pulls: () => pulls,
    pty_use: () => [],
  };
  if (!answers[cmd]) throw new Error(`The browser has no ${cmd}.`);
  return answers[cmd]() as T;
}
