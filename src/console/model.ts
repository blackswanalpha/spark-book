/* ============================================================
   sparkBook · src/console/model.ts
   What the host said, put together. Pure, so that it can be tested.
   ============================================================ */
import type { LiveAgent, SessionCard } from "@bridge/console";
import type { ThreadInfo } from "@store/threads";

/** A session, the program that has it open and the thread that it is. */
export interface Entry extends SessionCard { live: LiveAgent | null; thread: ThreadInfo | null }

export function entriesOf(cards: readonly SessionCard[], live: readonly LiveAgent[], threads: readonly ThreadInfo[]): Entry[] {
  const running = new Map(live.map((l) => [`${l.agent} ${l.session}`, l]));
  const held = new Map(threads.flatMap((t) => (t.session ? [[`${t.agent} ${t.session}`, t] as const] : [])));
  return cards.map((c) => ({ ...c, live: running.get(`${c.agent} ${c.id}`) ?? null, thread: held.get(`${c.agent} ${c.id}`) ?? null }));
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
