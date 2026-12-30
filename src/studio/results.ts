/* ============================================================
   sparkBook · src/studio/results.ts

   The media a turn made or changed. An agent makes most of it with other
   programs, and says nothing about files that this app could read. So the
   disk is asked: what was written between the start and the end of a turn
   is its result.

   Kept on this computer by turn, because the thread's own book does not
   know about it.
   ============================================================ */
import { create } from "zustand";
import { announceChange, onFileChanged } from "@bridge/events";
import { mediaList, type Media } from "@bridge/library";
import { isUnder } from "@store/explorer";
import { useThreads } from "@store/threads";
import { useTalks } from "../agents/runtime";
import { isWorking, lastTurn, type Turn } from "../agents/thread";
import { useLibrary } from "./library/media";
import { nameOf } from "./kinds";
import { lookAgain } from "./stage/version";
import { keepAll } from "./takes";

const KEY = "spark.studio.results";
const MAX_TURNS = 300;
/** More than this is a render of single frames. The newest are kept. */
const MAX_KEPT = 40;

type Results = Record<string, string[]>;
function read(): Results {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(kept ?? {}).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((p) => typeof p === "string")));
  } catch {
    return {};
  }
}
export const useResults = create<Results>(() => read());
export const turnKey = (thread: string, turn: string) => `${thread}/${turn}`;

const mentions = (turn: Turn | undefined, path: string) => {
  const name = nameOf(path);
  return Boolean(turn?.items.some((i) => (i.kind === "step"
    ? [i.title, i.detail, i.output, ...(i.files ?? []).map((f) => f.path)].some((t) => t?.includes(name))
    : i.text.includes(name))));
};

/** What of `media` the turn wrote. With several agents in one folder, a file
    that only others speak of is theirs. */
export function writtenBy(turn: Turn, media: Media[], others: Turn[]): string[] {
  // Some disks count in whole seconds.
  const from = Math.floor(turn.start / 1000) * 1000;
  const to = (turn.end ?? Infinity) + 1500;
  return media
    .filter((m) => m.modified >= from && m.modified <= to)
    .map((m) => m.path)
    .filter((p) => mentions(turn, p) || !others.some((o) => mentions(o, p)));
}

/** What the host told about since the turn began, which open files know. */
const told = new Set<string>();

async function collect(id: string): Promise<void> {
  const info = useThreads.getState().get(id);
  const turn = lastTurn(useTalks.getState().talks[id]?.thread ?? { turns: [] } as never);
  if (!info || !turn) return;
  const media = await mediaList(info.root).catch(() => null);
  if (!media) return;
  useLibrary.getState().put(info.root, media);
  const others = useThreads.getState().threads
    .filter((t) => t.id !== id && t.root === info.root)
    .flatMap((t) => lastTurn(useTalks.getState().talks[t.id]?.thread ?? { turns: [] } as never) ?? [])
    .filter((t) => (t.end ?? Infinity) >= turn.start);
  const paths = writtenBy(turn, media, others);
  const key = turnKey(id, turn.id);
  if (paths.join("\n") !== (useResults.getState()[key] ?? []).join("\n")) {
    const all = Object.entries({ ...useResults.getState(), [key]: paths }).filter(([, p]) => p.length).slice(-MAX_TURNS);
    useResults.setState(Object.fromEntries(all), true);
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all))); } catch { /* shown until the app closes */ }
  }
  if (!turn.end) return;
  // The stage shows the new version, also from a folder nobody watches.
  for (const path of paths) if (!told.has(path)) announceChange(path);
  told.clear();
  lookAgain();
  // Kept as well, so that the next turn can be compared with this one, also
  // for a file that no message named.
  await keepAll(paths.slice(0, MAX_KEPT), false);
}

let started = false;
/** Look for results from now on. */
export function watchResults(): void {
  if (started) return;
  started = true;
  useTalks.subscribe((s, was) => {
    if (s.talks === was.talks) return;
    for (const [id, talk] of Object.entries(s.talks)) {
      const before = was.talks[id];
      if (before && before.thread !== talk.thread && isWorking(before.thread) && !isWorking(talk.thread)) void collect(id);
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dirty = new Set<string>();
  void onFileChanged((ev) => {
    for (const [id, talk] of Object.entries(useTalks.getState().talks)) {
      const root = useThreads.getState().get(id)?.root;
      if (root && isWorking(talk.thread) && (ev.kind === "bulk" || isUnder(ev.path, root))) dirty.add(id);
    }
    if (!dirty.size) return;
    if (ev.path) told.add(ev.path);
    clearTimeout(timer);
    timer = setTimeout(() => { const ids = [...dirty]; dirty.clear(); ids.forEach((id) => void collect(id)); }, 700);
  });
}
