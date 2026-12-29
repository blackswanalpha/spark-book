/* ============================================================
   sparkBook · src/bridge/inFlight.ts
   Changes written to a file that no open tab holds, such as a note
   beside a clip or a card moved on the posts board. The unsaved check
   cannot see them, so closing the window waits here until they are on
   disk.
   ============================================================ */

const writes = new Set<Promise<unknown>>();

/** Marks `write` as something the window must not close on. */
export function inFlight<T>(write: Promise<T>): Promise<T> {
  writes.add(write);
  const over = () => { writes.delete(write); };
  write.then(over, over);
  return write;
}

/** Resolves once nothing is being written, or after five seconds: a disk
    that does not answer may not keep the window open. */
export async function written(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), 5000); });
  while (writes.size > 0) {
    if (await Promise.race([Promise.allSettled([...writes]), limit]) === "late") break;
  }
  clearTimeout(timer);
}
