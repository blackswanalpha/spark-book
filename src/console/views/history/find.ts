/* ============================================================
   sparkBook · src/console/views/history/find.ts
   Finding a session by what was said in it, and marking several.

   Plain words, and not the letters in order that Quick Open takes: those
   are found somewhere in nearly every prompt of a few lines.
   ============================================================ */
import type { Hit } from "@bridge/console";
import type { AgentId } from "../../../agents/thread";
import { keyOf, type Entry } from "../../model";

export const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word has to be somewhere in what the row shows. */
export function matches(e: Entry, words: readonly string[]): boolean {
  if (!words.length) return true;
  const text = [e.title, e.lastPrompt, e.recap, e.branch].join("\n").toLowerCase();
  return words.every((w) => text.includes(w));
}

export interface Filters { agent: AgentId | null; branch: string | null; pulls: boolean }

/** What there is to choose from. Nothing, where all sessions are alike. The
    agent used most comes first. */
export function choices(entries: readonly Entry[]): { agents: AgentId[]; branches: string[]; pulls: boolean } {
  const uses = (agent: AgentId) => entries.filter((e) => e.agent === agent).length;
  const agents = [...new Set(entries.map((e) => e.agent))].sort((a, b) => uses(b) - uses(a));
  const branches = [...new Set(entries.flatMap((e) => e.branch ?? []))];
  return {
    agents: agents.length > 1 ? agents : [],
    branches: branches.length > 1 ? branches : [],
    pulls: entries.some((e) => e.pulls.length > 0) && entries.some((e) => e.pulls.length === 0),
  };
}

export const passes = (e: Entry, by: Filters) =>
  (!by.agent || e.agent === by.agent) && (!by.branch || e.branch === by.branch) && (!by.pulls || e.pulls.length > 0);

/** A row, what it says under its title, and what in it was looked for. */
export interface Item { key: string; entry: Entry; line: { who: Hit["who"] | null; text: string } | null; words: readonly string[] }

/** The agent's word on where things stand, or else what was asked last. In a
    search it is the one that has the words. */
export function itemOf(entry: Entry, words: readonly string[]): Item {
  const lines = [entry.recap, entry.lastPrompt].filter((t): t is string => !!t && t !== entry.title);
  const text = lines.find((t) => words.some((w) => t.toLowerCase().includes(w))) ?? lines[0];
  return { key: keyOf(entry), entry, line: text ? { who: null, text } : null, words };
}

/** The sessions in which it was said and that are not listed already. The host
    looks for the query as it stands, so its words are not marked one by one. */
export function insideOf(query: string, hits: readonly Hit[], entries: readonly Entry[], listed: ReadonlySet<string>): Item[] {
  const phrase = [wordsOf(query).join(" ")];
  const known = new Map(entries.map((e) => [keyOf(e), e]));
  const items = new Map<string, Item>();
  for (const { agent, id, who, text } of hits) {
    const key = keyOf({ agent, id });
    const entry = known.get(key);
    if (entry && !listed.has(key) && !items.has(key)) items.set(key, { key, entry, line: { who, text }, words: phrase });
  }
  return [...items.values()];
}

/** `text` in pieces, of which every second one is a word that was looked for. */
export function pieces(text: string, words: readonly string[]): string[] {
  if (!words.length) return [text];
  const longestFirst = [...words].sort((a, b) => b.length - a.length);
  return text.split(new RegExp(`(${longestFirst.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu"));
}

/** How much of a long text stands before the first word that was found. */
const BEFORE = 24;
const MOST = 280;

/** One line, from shortly before the first word that was found. */
export function excerpt(text: string, words: readonly string[]): string {
  const line = text.replace(/\s+/g, " ").trim();
  const [before] = pieces(line, words);
  if (!words.length || before.length === line.length || before.length <= BEFORE) return line.slice(0, MOST);
  const start = before.length - BEFORE;
  const word = before.indexOf(" ", start);
  const from = word < 0 ? start : word + 1;
  return `…${line.slice(from, from + MOST)}`;
}

/* ---------- Several at once ---------- */

export interface Marks {
  keys: ReadonlySet<string>;
  /** Where a range starts: the row marked last by itself. */
  from: string | null;
  /** Marked before the range, which can still grow and shrink. */
  kept: ReadonlySet<string>;
}
export const NO_MARKS: Marks = { keys: new Set(), from: null, kept: new Set() };

export function markOne(was: Marks, key: string): Marks {
  const keys = new Set(was.keys);
  if (!keys.delete(key)) keys.add(key);
  return { keys, from: key, kept: keys };
}

/** All rows of `order` up to `to`, from the one marked last or else `from`. */
export function markTo(was: Marks, order: readonly string[], from: string, to: string): Marks {
  const start = was.from !== null && order.includes(was.from) ? was.from : from;
  const ends = [order.indexOf(start), order.indexOf(to)].sort((a, b) => a - b);
  return { keys: new Set([...was.kept, ...order.slice(ends[0], ends[1] + 1)]), from: start, kept: was.kept };
}
