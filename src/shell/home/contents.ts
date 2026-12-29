/* ============================================================
   sparkBook · src/shell/home/contents.ts
   What a project holds, for its home page: the posts, storyboards and
   clips among its files, and the tasks it declares.
   ============================================================ */
import { useCallback, useEffect, useMemo, useState } from "react";
import { listProjectFiles, readFile, stat } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { parseShots, totalSeconds } from "@/content/shots";
import { isUnder } from "@store/explorer";
import { detectTasks, type ProjectTask } from "@shell/project/tasks";

/** Changes come in bursts (a checkout, a build). Read once they settle. */
const SETTLE = 400;

export interface Contents {
  posts: string[];
  boards: string[];
  clips: string[];
  tasks: ProjectTask[];
}

const CLIP = /\.(mp4|m4v|mov|webm|mkv)$/i;

export function sortFiles(root: string, files: readonly string[]): Omit<Contents, "tasks"> {
  const base = root.replace(/\/$/, "");
  const pick = (test: RegExp) => files.filter((f) => test.test(f)).map((f) => `${base}/${f}`);
  return {
    // Named by day, so the reverse is newest first.
    posts: pick(/\.post\.md$/i).sort().reverse(),
    boards: pick(/\.shots\.md$/i).sort(),
    clips: pick(CLIP).sort(),
  };
}

/** The scripts someone reaches for daily, before the rest. */
const DAILY = ["dev", "start", "run", "test", "build", "lint"];
export function sortTasks(tasks: readonly ProjectTask[]): ProjectTask[] {
  const rank = (t: ProjectTask) => {
    // An id is `source:name`, and a name may have parts: `test:watch`.
    const i = DAILY.indexOf(t.id.slice(t.source.length + 1).split(":")[0]);
    return i < 0 ? DAILY.length : i;
  };
  return [...tasks].sort((a, b) => rank(a) - rank(b));
}

export function useContents(root: string): { contents: Contents | null; gone: boolean; again: () => void } {
  const [found, setFound] = useState<{ root: string; contents: Contents | null } | null>(null);
  const [looks, setLooks] = useState(0);
  const again = useCallback(() => setLooks((n) => n + 1), []);
  useEffect(() => {
    let left = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const gone = await stat(root).then(() => false, (e) => (e as { kind?: string } | null)?.kind === "NotFound");
      const [files, tasks] = gone ? [[], []] : await Promise.all([
        listProjectFiles(root).then((r) => r.files, () => []),
        detectTasks(root),
      ]);
      if (!left) setFound({ root, contents: gone ? null : { ...sortFiles(root, files), tasks: sortTasks(tasks) } });
    };
    void read();
    let off: (() => void) | undefined;
    void onFileChanged((e) => {
      // Edits inside a file do not change what the project holds.
      if (e.kind === "modified" || !isUnder(e.path, root)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void read(), SETTLE);
    }).then((un) => { if (left) un(); else off = un; });
    return () => { left = true; clearTimeout(timer); off?.(); };
  }, [root, looks]);
  const mine = found?.root === root ? found : null;
  return { contents: mine?.contents ?? null, gone: mine !== null && mine.contents === null, again };
}

export interface BoardInfo { path: string; title: string; shots: number; seconds: number }

/** Title, shots and running time of each storyboard. */
export function useBoards(paths: readonly string[]): BoardInfo[] {
  const key = paths.join("\n");
  const [infos, setInfos] = useState<BoardInfo[]>([]);
  useEffect(() => {
    let gone = false;
    void Promise.all(key.split("\n").filter(Boolean).map(async (path) => {
      const board = parseShots(await readFile(path).catch(() => ""));
      return { path, title: board.title || nameOf(path).replace(/\.shots\.md$/i, ""), shots: board.shots.length, seconds: totalSeconds(board) };
    })).then((all) => { if (!gone) setInfos(all); });
    return () => { gone = true; };
  }, [key]);
  return useMemo(() => infos.filter((i) => key.split("\n").includes(i.path)), [infos, key]);
}

export const nameOf = (path: string) => path.split("/").pop() ?? path;

/** Where a file sits, seen from the project: `src/shell`. */
export function folderIn(path: string, root: string | null): string {
  const folder = path.slice(0, -nameOf(path).length - 1);
  if (!root) return folder;
  const base = root.replace(/\/$/, "");
  return folder === base ? "" : folder.startsWith(`${base}/`) ? folder.slice(base.length + 1) : folder;
}
