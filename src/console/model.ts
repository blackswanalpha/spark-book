/* ============================================================
   sparkBook · src/console/model.ts
   What the host said, put together. Pure, so that it can be tested.
   ============================================================ */
import type { LiveAgent, SessionCard } from "@bridge/console";
import type { ThreadInfo } from "@store/threads";
import type { AgentId } from "../agents/thread";
import type { Way } from "./launch";

/** A session, the program that has it open and the thread that it is. */
export interface Entry extends SessionCard { live: LiveAgent | null; thread: ThreadInfo | null }

export function entriesOf(cards: readonly SessionCard[], live: readonly LiveAgent[], threads: readonly ThreadInfo[]): Entry[] {
  const running = new Map(live.map((l) => [keyOf({ agent: l.agent, id: l.session }), l]));
  const held = new Map(threads.flatMap((t) => (t.session ? [[keyOf({ agent: t.agent, id: t.session }), t] as const] : [])));
  return cards.map((c) => ({ ...c, live: running.get(keyOf(c)) ?? null, thread: held.get(keyOf(c)) ?? null }));
}

/** Whether they look the same in a list. An agent at work changes something
    about its session all the time, and most of that is on no row. */
export function sameEntry(a: Entry, b: Entry): boolean {
  if (a === b) return true;
  const { live, thread, pulls, ...rest } = a;
  return (Object.keys(rest) as (keyof typeof rest)[]).every((k) => a[k] === b[k])
    && live?.status === b.live?.status && live?.terminal === b.live?.terminal && live?.attended === b.live?.attended
    && thread?.id === b.thread?.id && thread?.stand === b.thread?.stand
    && pulls.length === b.pulls.length && pulls.every((p, i) => p.url === b.pulls[i].url);
}

const dayOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Today, Yesterday, the weekday within the last week, then the date. */
export function dayName(t: number, now: number): string {
  // Rounded, since a day with a clock change is an hour longer or shorter.
  const days = Math.round((dayOf(now) - dayOf(t)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const d = new Date(t);
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

/** In the order they come, which has to be the latest first. */
export function byDay<T>(items: readonly T[], at: (item: T) => number, now: number): { day: string; items: T[] }[] {
  const days: { day: string; items: T[] }[] = [];
  for (const item of items) {
    const day = dayName(at(item), now);
    if (days[days.length - 1]?.day === day) days[days.length - 1].items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

export const dollars = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(n < 100 ? 2 : 0)}`);

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { timeStyle: "short" });

/** From when to when: "Today, 14:02 to 16:30". */
export function when(from: number, to: number, now: number): string {
  const first = `${dayName(from, now)}, ${clock(from)}`;
  if (dayOf(from) === dayOf(to)) return clock(from) === clock(to) ? first : `${first} to ${clock(to)}`;
  return `${first} to ${dayName(to, now).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}, ${clock(to)}`;
}

/** The time of day, and the day too when it is not the one of `after`. */
export const moment = (t: number, now: number, after = now) => (dayOf(t) === dayOf(after) ? clock(t) : `${dayName(t, now)}, ${clock(t)}`);

/** 80,100 is "80K": what matters is how many, not which. */
export const roughly = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: n < 1e6 ? 0 : 1 }).format(n);

/** One name for one session, also as an id in the page. */
export const keyOf = (s: { agent: AgentId; id: string }) => `${s.agent}-${s.id}`;

/** How an open session stands. Null when nothing has it open. */
export function standing({ live, thread }: Pick<Entry, "live" | "thread">): { says: string; tone: "busy" | "attention" | "quiet" } | null {
  const at = thread?.stand === "working" ? "busy" : thread?.stand === "waiting" ? "waiting" : live?.status;
  if (!at) return null;
  // Neither in a terminal of sparkBook nor a thread of it.
  const where = thread || live?.terminal ? "" : live?.attended === false ? " in the background" : " elsewhere";
  if (at === "busy") return { says: `Working${where}`, tone: "busy" };
  if (at === "waiting") return { says: `Waits for you${where}`, tone: "attention" };
  return { says: `Open${where}`, tone: "quiet" };
}

/** What a press on a session does. One that runs elsewhere cannot be opened
    a second time, only gone on with in a copy. */
export function wayOn({ live, thread }: Pick<Entry, "live" | "thread">): { label: "Show" | "Resume" | "Fork"; way: Way } {
  if (live?.terminal) return { label: "Show", way: "resume" };
  return live && !thread ? { label: "Fork", way: "fork" } : { label: "Resume", way: "resume" };
}
