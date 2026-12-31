/* ============================================================
   sparkBook · src/console/views/artifacts/reading.ts
   Reads what sessions made out of their transcripts. One of them can be
   166 MB, so they are read one after another, only while somebody looks,
   and what was read is kept.
   ============================================================ */
import { useCallback, useEffect, useMemo, useState } from "react";
import { hostErrorMessage } from "@bridge/checkpoint";
import { consoleSession, type SessionCard } from "@bridge/console";
import { keyOf } from "../../model";
import type { Found } from "./items";

/** So many of the latest sessions are read, and so many more at a time. */
export const STEP = 8;
/** The transcript of a session at work changes all the time. It is read again
    this much later at the earliest. */
const AGAIN = 60_000;

interface Read extends Found { /** The card's, when it was read. */ updated: number; /** Epoch ms. */ at: number; error: string | null }
const reads = new Map<string, Read>();
/** Goes up with every read, so that a view is drawn once for each. */
let version = 0;
function keep(card: SessionCard, read: Read) {
  reads.set(keyOf(card), read);
  version++;
}

/** One for the whole window: a view that comes back waits for what an earlier
    one still reads. */
let line: Promise<void> = Promise.resolve();

/** How long until it has to be read. Null when what is kept is all there is. */
function dueIn(card: SessionCard): number | null {
  const read = reads.get(keyOf(card));
  if (!read) return 0;
  return read.updated === card.updated ? null : Math.max(0, read.at + AGAIN - Date.now());
}

async function readNow(card: SessionCard) {
  const was = reads.get(keyOf(card));
  const about = { updated: card.updated, error: null };
  try {
    const { files, links, pulls } = await consoleSession(card.agent, card.id);
    keep(card, { ...about, files, links, pulls, at: Date.now() });
  } catch (e) {
    // Not tried again by itself until the session goes on.
    keep(card, { ...about, files: was?.files ?? [], links: was?.links ?? [], pulls: was?.pulls ?? [], at: Date.now(), error: hostErrorMessage(e) });
  }
}

export interface Reading {
  /** By session. Also of those that are no longer among the `upTo` latest. */
  found: ReadonlyMap<string, Found>;
  /** How many of those asked for were read. */
  done: number;
  asked: number;
  failed: { card: SessionCard; error: string }[];
  /** Try those that failed once more. */
  again: () => void;
}

/** What the `upTo` latest of `cards` made, and what is known of the others.
    Nothing is read while it is not `on`: Studio mode hides the console and
    leaves it mounted. */
export function useReading(cards: readonly SessionCard[] | null, upTo: number, on: boolean): Reading {
  const [turn, setTurn] = useState(version);
  /** Looks again at what has to be read. */
  const look = useCallback(() => setTurn(++version), []);
  const asked = useMemo(() => (cards ?? []).slice(0, upTo), [cards, upTo]);

  useEffect(() => {
    if (!on) return;
    let left = false;
    let later = Infinity;
    for (const card of asked) {
      const wait = dueIn(card);
      if (wait === null) continue;
      if (wait > 0) { later = Math.min(later, wait); continue; }
      line = line.then(async () => {
        if (left || document.hidden) return;
        if (dueIn(card) === 0) await readNow(card);
        // Also what an earlier view was still reading.
        setTurn(version);
      });
    }
    const timer = later < Infinity ? setTimeout(look, later) : undefined;
    const back = () => { if (!document.hidden) look(); };
    document.addEventListener("visibilitychange", back);
    return () => { left = true; clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
  }, [asked, turn, look, on]);

  return useMemo(() => {
    const read = (card: SessionCard) => reads.get(keyOf(card));
    const failed = asked.flatMap((card) => { const error = read(card)?.error; return error ? [{ card, error }] : []; });
    return {
      found: new Map((cards ?? []).flatMap((c) => { const r = read(c); return r ? [[keyOf(c), r] as const] : []; })),
      done: asked.filter(read).length,
      asked: asked.length,
      failed,
      again: () => {
        for (const { card } of failed) keep(card, { ...reads.get(keyOf(card))!, updated: 0, at: 0, error: null });
        look();
      },
    };
    // `turn` says that something was read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, asked, turn, look]);
}
