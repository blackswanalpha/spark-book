/* ============================================================
   sparkBook · src/console/usePolled.ts
   Something the host is asked for again and again while it is on screen.

   The last answer to each question is kept, so a view that comes back has
   something to show at once. Nothing is asked while the window or, in Studio
   mode, the console is hidden, and never a second time while the first
   answer is still on its way.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import { hostErrorMessage } from "@bridge/checkpoint";
import { useStudioMode } from "@studio/mode";

const answers = new Map<string, { text: string; data: unknown }>();
/** Projects come and go, and their histories are long. */
const KEPT = 40;

/** Without a change in it the old object stays, and nothing is drawn. */
function keep<T>(key: string, data: T): T {
  const text = JSON.stringify(data) ?? "";
  const was = answers.get(key);
  answers.delete(key);
  const now = was?.text === text ? was : { text, data };
  answers.set(key, now);
  if (answers.size > KEPT) answers.delete(answers.keys().next().value as string);
  return now.data as T;
}

export interface Polled<T> {
  /** Null until the first answer. */
  data: T | null;
  /** Why the last try failed. The data is then from before. */
  error: string | null;
  /** Ask now. */
  again: () => void;
}

/** Asks `read` now and every `every` ms. A null `key` asks nothing. Use one
    key for one question: "sessions /home/me/app". */
export function usePolled<T>(key: string | null, read: () => Promise<T>, every: number): Polled<T> {
  const [got, setGot] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  const [asked, setAsked] = useState(0);
  const latest = useRef(read);
  latest.current = read;
  const hidden = useStudioMode();

  useEffect(() => {
    if (key === null || hidden) return;
    let gone = false;
    let busy = false;
    const ask = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = keep(key, await latest.current());
        if (!gone) setGot((g) => (g.key === key && g.data === data && !g.error ? g : { key, data, error: null }));
      } catch (e) {
        if (!gone) setGot({ key, data: (answers.get(key)?.data as T | undefined) ?? null, error: hostErrorMessage(e) });
      } finally {
        busy = false;
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), every);
    const back = () => { if (!document.hidden) void ask(); };
    document.addEventListener("visibilitychange", back);
    return () => { gone = true; clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [key, every, asked, hidden]);

  const again = useCallback(() => setAsked((n) => n + 1), []);
  const mine = got.key === key ? got : { data: key === null ? null : (answers.get(key)?.data as T | undefined) ?? null, error: null };
  return { data: mine.data, error: mine.error, again };
}
