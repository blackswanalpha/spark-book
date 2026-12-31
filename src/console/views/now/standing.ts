/* ============================================================
   sparkBook · src/console/views/now/standing.ts
   Who waits for the user, who works, and what lies ready to go on with.
   Pure. It is worked out in one place so that a thing is in one list
   only: an agent in a tab can be a session, a program and a bell at once.
   ============================================================ */
import type { LiveAgent, SessionCard, ShellUse } from "@bridge/console";
import { isUnder } from "@store/explorer";
import { hostSession, type useTerminal } from "@store/terminal";
import { needsYou, type ThreadInfo } from "@store/threads";
import { AGENTS } from "@shell/agents";
import { displayName } from "@shell/Terminal/sessions";
import type { AgentId } from "../../../agents/thread";
import { keyOf } from "../../model";

export const agentName = (id: AgentId) => AGENTS.find((a) => a.id === id)?.name ?? id;

/* ---------- Terminals ---------- */

/** What the console has to know of a terminal's tab. */
export interface Tab {
  id: string;
  name: string;
  /** The host's id of its shell, while that runs. */
  host: string | null;
  end: "exited" | "failed" | null;
  bell: boolean;
}

type Terminals = ReturnType<typeof useTerminal.getState>;

/** The tabs of the project in front. */
export const tabsIn = (s: Pick<Terminals, "sessions" | "bells" | "statuses">): Tab[] =>
  s.sessions.map((x) => {
    const phase = s.statuses[x.id]?.phase;
    return {
      id: x.id, name: displayName(x), host: hostSession(s, x) ?? null,
      end: phase === "exited" || phase === "failed" ? phase : null,
      bell: s.bells.has(x.id),
    };
  });

export const shellOf = (tab: Tab, shells: readonly ShellUse[]) => (tab.host ? shells.find((u) => u.id === tab.host) : undefined);

/** Those shown of a long list: what is in use comes before what is not, and
    they stay in the order of the tabs. */
export function firstTabs(tabs: readonly Tab[], unused: ReadonlySet<string>, most: number): Tab[] {
  if (tabs.length <= most) return [...tabs];
  const kept = new Set([...tabs.filter((t) => !unused.has(t.id)), ...tabs.filter((t) => unused.has(t.id))].slice(0, most));
  return tabs.filter((t) => kept.has(t));
}

/* ---------- Agents, threads and bells ---------- */

/** An agent in a terminal, a thread of the Studio, or a tab that rang. */
export type Thing = {
  /** The same wherever the thing is listed. */
  key: string;
  title: string;
  /** Null when nobody wrote it down. */
  since: number | null;
  card: SessionCard | null;
} & (
  | { kind: "agent"; live: LiveAgent }
  | { kind: "thread"; thread: ThreadInfo }
  | { kind: "bell"; tab: Tab; live: LiveAgent | null }
);

export interface Standing { needs: Thing[]; working: Thing[]; ready: SessionCard[] }

/** Nothing was said in it yet, or the host does not know what. */
const UNTITLED = "Untitled session";

const longestFirst = (a: Thing, b: Thing) => (a.since ?? Infinity) - (b.since ?? Infinity) || 0;

export function standing({ root, cards, live, threads, tabs }: {
  root: string;
  cards: readonly SessionCard[];
  live: readonly LiveAgent[];
  threads: readonly ThreadInfo[];
  tabs: readonly Tab[];
}): Standing {
  const byKey = new Map(cards.map((c) => [keyOf(c), c]));
  const needs: Thing[] = [], working: Thing[] = [];
  const taken = new Set<string>();
  // The Studio runs its agents in no terminal, so one that is in a terminal
  // has left it, whatever its thread still says.
  const left = new Set(live.flatMap((l) => (l.terminal ? [keyOf({ agent: l.agent, id: l.session })] : [])));

  for (const thread of threads) {
    if (!isUnder(thread.root, root) || (thread.session && left.has(keyOf({ agent: thread.agent, id: thread.session })))) continue;
    const works = thread.stand === "working";
    const needed = !thread.settled && needsYou(thread);
    // One that is put away while it asks is still not free to go on with.
    if (thread.session && (works || needed || thread.stand === "waiting")) taken.add(keyOf({ agent: thread.agent, id: thread.session }));
    if (!works && !needed) continue;
    (works ? working : needs).push({
      kind: "thread", key: `thread ${thread.id}`, title: thread.title, since: thread.updated, thread,
      card: thread.session ? byKey.get(keyOf({ agent: thread.agent, id: thread.session })) ?? null : null,
    });
  }

  const inTab = new Map<string, LiveAgent>();
  for (const agent of live) {
    const key = keyOf({ agent: agent.agent, id: agent.session });
    // The Studio runs its agents as programs too. There the thread knows more.
    if (taken.has(key)) continue;
    if (!agent.attended) {
      // Nobody can go on with it now, but a thread can be taken over.
      if (!threads.some((t) => t.agent === agent.agent && t.session === agent.session)) taken.add(key);
      continue;
    }
    taken.add(key);
    if (agent.terminal) inTab.set(agent.terminal, agent);
    if (agent.status === "idle") continue;
    const card = byKey.get(key) ?? null;
    (agent.status === "waiting" ? needs : working).push({
      kind: "agent", key, title: titleOf(agent, card), live: agent, card,
      // Codex says nowhere when it began. What is known moves with every word it writes.
      since: agent.agent === "codex" && agent.status === "busy" ? null : agent.since,
    });
  }

  for (const tab of tabs) {
    if (!tab.bell) continue;
    const agent = tab.host ? inTab.get(tab.host) ?? null : null;
    // It is listed already, or it has gone on since it rang.
    if (agent && agent.status !== "idle") continue;
    const card = agent ? byKey.get(keyOf({ agent: agent.agent, id: agent.session })) ?? null : null;
    needs.push({
      kind: "bell", key: agent ? keyOf({ agent: agent.agent, id: agent.session }) : `tab ${tab.id}`,
      title: agent ? titleOf(agent, card) : tab.name, since: agent?.since ?? null, tab, live: agent, card,
    });
  }

  return {
    needs: needs.sort(longestFirst),
    working: working.sort(longestFirst),
    ready: cards.filter((c) => !taken.has(keyOf(c))),
  };
}

function titleOf(agent: LiveAgent, card: SessionCard | null): string {
  return card?.title || agent.name || UNTITLED;
}

/** What the agent in a tab talks about, where the tab does not say it. */
export function topicOf(tab: Tab, live: readonly LiveAgent[], cards: readonly SessionCard[]): string | null {
  const agent = tab.host ? live.find((l) => l.terminal === tab.host) : undefined;
  if (!agent) return null;
  const title = titleOf(agent, cards.find((c) => c.agent === agent.agent && c.id === agent.session) ?? null);
  return title === tab.name || title === UNTITLED ? null : title;
}
