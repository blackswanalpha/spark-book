/* ============================================================
   sparkBook · src/editor/SocialComposer/draft.ts

   A post being edited. What is typed waits here for a pause, as the
   fields that changed rather than as a copy of the file, so an edit made
   elsewhere in the meantime is not undone by it.
   ============================================================ */
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { useDocs } from "@store/documents";
import { parsePost, patchPost, type Post, type PostPatch } from "@/content/post";

/** A pause this long ends a burst of typing, and with it an undo step. */
const PAUSE = 500;
const MARKER = /<!--\s*platform:/i;

export interface PostDraft {
  post: Post;
  /** Take in typing. */
  type: (patch: PostPatch) => void;
  /** Change something at once, as its own undo step. */
  commit: (patch: PostPatch) => void;
  /** Hand over what is waiting. */
  flush: () => void;
}

export function usePostDraft(docId: string): PostDraft {
  const raw = useDocs((s) => s.docs[docId]?.raw ?? "");
  const waiting = useRef<PostPatch | null>(null);
  const timer = useRef<number>();
  const [version, changed] = useReducer((n: number) => n + 1, 0);

  const commit = useCallback((patch: PostPatch) => {
    window.clearTimeout(timer.current);
    const typed = waiting.current;
    waiting.current = null;
    // Two steps, so that undoing the click does not take the typing with it.
    for (const step of [typed, patch]) {
      const { docs, setRaw } = useDocs.getState();
      if (step && docs[docId]) setRaw(docId, patchPost(docs[docId].raw, step));
    }
    changed();
  }, [docId]);

  const flush = useCallback(() => {
    if (waiting.current) commit({});
  }, [commit]);

  const type = useCallback((patch: PostPatch) => {
    const was = waiting.current;
    waiting.current = { ...was, ...patch, ...(patch.own && { own: { ...was?.own, ...patch.own } }) };
    changed();
    window.clearTimeout(timer.current);
    // A marker typed into the text starts a section of its own. It has to
    // reach the file before the next key, which will only see the text
    // above it.
    if (MARKER.test([patch.shared, ...Object.values(patch.own ?? {})].join("\n"))) flush();
    else timer.current = window.setTimeout(flush, PAUSE);
  }, [flush]);

  useEffect(() => {
    const onFlush = (e: Event) => {
      const { id } = (e as CustomEvent<{ id?: string } | undefined>).detail ?? {};
      if (!id || id === docId) flush();
    };
    window.addEventListener("spark:surface:flush", onFlush);
    return () => {
      window.removeEventListener("spark:surface:flush", onFlush);
      flush();
    };
  }, [docId, flush]);

  const post = useMemo(
    () => parsePost(waiting.current ? patchPost(raw, waiting.current) : raw),
    // `version` stands for `waiting`, which a render cannot see change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, version],
  );

  return { post, type, commit, flush };
}
