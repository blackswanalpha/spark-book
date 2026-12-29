/* ============================================================
   sparkBook · src/editor/PostsBoard/posts.ts

   The posts of a project, read from their files, or from the editor for
   those that are open there, and the one way to change a field of them.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { readFile, writeFile } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { inFlight } from "@bridge/inFlight";
import { flushSurfaces, useDocs } from "@store/documents";
import { parsePost, patchPost, type Post, type PostPatch } from "@/content/post";

export interface Entry { path: string; post: Post }

export interface Posts {
  entries: Entry[];
  loaded: boolean;
  /** Files that could not be read. */
  failed: string[];
  reload: () => void;
  /** Shows the change at once. Rejects, with the change taken back, if it
      could not be written. */
  change: (path: string, patch: PostPatch) => Promise<void>;
}

const openDoc = (path: string) => Object.values(useDocs.getState().docs).find((d) => d.path === path);

/** Write `patch` to the file at `path`. Gives back the file's new text. */
async function write(path: string, patch: PostPatch): Promise<string> {
  const onDisk = openDoc(path) ? "" : await readFile(path);
  const open = openDoc(path);
  if (!open) {
    const next = patchPost(onDisk, patch);
    await writeFile(path, next);
    return next;
  }
  const { id } = open;
  flushSurfaces(id);
  const { docs, setRaw, saveDocument } = useDocs.getState();
  const { raw, dirty } = docs[id];
  const next = patchPost(raw, patch);
  setRaw(id, next);
  // Someone's unsaved text is theirs to save. Without any, the tab would be
  // left unsaved by a change made on another page.
  if (dirty) return next;
  const saved = await saveDocument(id);
  if (saved.ok) return next;
  if (useDocs.getState().docs[id]?.raw === next) setRaw(id, raw);
  throw saved.reason === "error" ? saved.error : new Error("The file has changed on disk.");
}

export function usePosts(paths: string[]): Posts {
  const key = paths.join("\n");
  const list = useMemo(() => key.split("\n").filter(Boolean), [key]);
  /** Text by path. Null is a file that could not be read. */
  const [texts, setTexts] = useState<Record<string, string | null>>({});
  const [moving, setMoving] = useState<{ path: string; patch: PostPatch }[]>([]);
  const inEditor = useDocs(useShallow((s) => {
    const docs = Object.values(s.docs);
    return list.map((path) => docs.find((d) => d.path === path)?.raw ?? null);
  }));

  // Counts what happened to each file, so that a slow read cannot bring
  // back a text older than the last write.
  const turns = useRef(new Map<string, number>());
  const turn = (path: string) => {
    const n = (turns.current.get(path) ?? 0) + 1;
    turns.current.set(path, n);
    return n;
  };

  const read = useCallback(async (path: string) => {
    const mine = turn(path);
    const text = await readFile(path).catch(() => null);
    if (turns.current.get(path) === mine) setTexts((t) => ({ ...t, [path]: text }));
  }, []);
  const reload = useCallback(() => list.forEach((p) => void read(p)), [list, read]);

  // Also when a tab closes: the file is read again from then on.
  const closed = list.filter((_, i) => inEditor[i] === null).join("\n");
  useEffect(() => closed.split("\n").filter(Boolean).forEach((p) => void read(p)), [closed, read]);

  useEffect(() => {
    let stop: (() => void) | null = null;
    let gone = false;
    const ours = new Set(list);
    void onFileChanged(({ path, kind, from }) => {
      if (kind === "bulk") return reload();
      const lost = kind === "removed" ? path : from;
      if (lost && ours.has(lost)) {
        turn(lost);
        setTexts(({ [lost]: _, ...rest }) => rest);
      }
      if (kind !== "removed" && ours.has(path)) void read(path);
    }).then((off) => { if (gone) off(); else stop = off; });
    return () => { gone = true; stop?.(); };
  }, [list, read, reload]);

  const queue = useRef(new Map<string, Promise<unknown>>());
  const change = useCallback((path: string, patch: PostPatch) => {
    const move = { path, patch };
    setMoving((m) => [...m, move]);
    const run = async () => {
      turn(path);
      try {
        const text = await write(path, patch);
        turn(path);
        setTexts((t) => ({ ...t, [path]: text }));
      } finally {
        setMoving((m) => m.filter((x) => x !== move));
      }
    };
    const done = inFlight((queue.current.get(path) ?? Promise.resolve()).then(run, run));
    queue.current.set(path, done.catch(() => {}));
    return done;
  }, []);

  const entries = useMemo(() => list.flatMap((path, i): Entry[] => {
    const text = inEditor[i] ?? texts[path];
    if (text == null) return [];
    const post = moving.filter((m) => m.path === path).reduce<Post>((p, m) => ({ ...p, ...m.patch } as Post), parsePost(text));
    return [{ path, post }];
  }), [list, inEditor, texts, moving]);

  const known = (path: string, i: number) => inEditor[i] !== null || path in texts;
  return {
    entries,
    loaded: list.every(known),
    failed: list.filter((path, i) => inEditor[i] === null && texts[path] === null),
    reload,
    change,
  };
}
