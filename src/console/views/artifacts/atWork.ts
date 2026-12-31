/* sparkBook · src/console/views/artifacts/atWork.ts · which session something was made in, as far as times can tell. */
import type { LiveAgent, SessionCard } from "@bridge/console";

/** The session that was at work at `t`. Null when there was none, and when
    there were two: then nobody can say which of them it was. */
export function onlyAtWork(cards: readonly SessionCard[], live: readonly LiveAgent[], t: number): SessionCard | null {
  let one: SessionCard | null = null;
  for (const c of cards) {
    // Nothing is written down while a long command runs, so one that is busy
    // counts as at work up to now.
    const past = t > c.updated && !live.some((l) => l.status === "busy" && l.agent === c.agent && l.session === c.id);
    if (t < c.started || past) continue;
    if (one) return null;
    one = c;
  }
  return one;
}
