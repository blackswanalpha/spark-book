/* ============================================================
   sparkBook · src/editor/SocialComposer/media.ts
   The files a post goes out with: how it names them, and how they
   get on screen.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  extname, imageMime, isTauri, mediaAllow, mediaMime, mediaUrl, readFileBase64, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS,
} from "@bridge/commands";
import { base64ToObjectUrl } from "@lib/binary";
import { resolveFrom } from "@editor/shared/text/links";

export const MEDIA_EXTENSIONS: string[] = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS];

export function mediaKind(path: string): "image" | "video" | null {
  const ext = extname(path);
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return "image";
  return (VIDEO_EXTENSIONS as readonly string[]).includes(ext) ? "video" : null;
}

export const isAbsolute = (path: string) => /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path);

/** `file` as the post at `post` writes it: relative, with "/" between folders. */
export function pathInPost(post: string | null, file: string): string {
  if (!post) return file;
  const windows = /^[a-z]:/i.test(post);
  const split = (p: string) => p.split(windows ? /[\\/]/ : "/");
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  const from = split(post).slice(0, -1);
  const to = split(file);
  if (!same(from[0], to[0])) return file;
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && same(from[shared], to[shared])) shared++;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
}

/** The file `link` names in the post at `post`, or null when that cannot be known. */
export function pathOnDisk(post: string | null, link: string): string | null {
  if (isAbsolute(link)) return link;
  return post ? resolveFrom(post, link) : null;
}

export interface MediaSource {
  url: string | null;
  /** The file is not there, or this machine cannot show it. */
  failed: boolean;
}

const LOADING: MediaSource = { url: null, failed: false };

const streamed = (path: string) => (
  mediaKind(path) === "video" ? mediaUrl(path) : mediaAllow(path).then(() => convertFileSrc(path))
);

/**
 * Something to point an <img> or a <video> at, for a file on disk. Streams
 * where the host can and reads the file whole where it cannot. Hand the
 * element's `error` event to `onError`: it falls back once, then gives up.
 */
export function useMediaSource(path: string | null): MediaSource & { onError: () => void } {
  const [source, setSource] = useState<MediaSource>(LOADING);
  const blob = useRef<string | null>(null);
  const run = useRef(0);

  const readWhole = useCallback(async (file: string, id: number) => {
    const bytes = await readFileBase64(file);
    if (run.current !== id) return;
    blob.current = base64ToObjectUrl(bytes, mediaKind(file) === "video" ? mediaMime(file) : imageMime(file));
    setSource({ url: blob.current, failed: false });
  }, []);

  const fail = useCallback((id: number) => {
    if (run.current === id) setSource({ url: null, failed: true });
  }, []);

  useEffect(() => {
    const id = ++run.current;
    setSource(path ? LOADING : { url: null, failed: true });
    if (path) {
      const load = isTauri
        ? streamed(path).then((url) => { if (run.current === id) setSource({ url, failed: false }); })
        : readWhole(path, id);
      load.catch(() => fail(id));
    }
    return () => {
      // A counter, not an element: its value at that moment is the one to raise.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      run.current++;
      if (blob.current) URL.revokeObjectURL(blob.current);
      blob.current = null;
    };
  }, [path, readWhole, fail]);

  const onError = useCallback(() => {
    const id = run.current;
    if (path && isTauri && !blob.current) readWhole(path, id).catch(() => fail(id));
    else fail(id);
  }, [path, readWhole, fail]);

  return { ...source, onError };
}
