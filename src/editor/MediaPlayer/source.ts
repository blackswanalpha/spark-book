/* ============================================================
   sparkBook · src/editor/MediaPlayer/source.ts
   Where the <video>/<audio> element gets its bytes.

   Order of preference:
   1. Bytes already in the document (browser mock, restored
      checkpoint) → blob URL.
   2. Tauri → the asset protocol. The host adds this one file to
      the scope and the engine streams it with range requests, so
      a 4 GB film opens as fast as a 4 MB one and seeks anywhere.
   3. Otherwise, or when the engine rejects the asset URL, read the
      file through the host and play it from a blob URL, provided
      it is small enough to hold in memory.

   A file that is written again while it is open is loaded again once
   it has stopped growing.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isTauri, mediaAllow, mediaMime, readFileBase64, stat, extname } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { base64ToObjectUrl, formatBytes } from "@lib/binary";
import type { OpenDoc } from "@store/documents";
import { probeUrl, type MediaInfo } from "./probe";

/** Largest file played from memory when streaming is unavailable. */
export const BLOB_LIMIT = 256 * 1024 * 1024;

export type SourceVia = "asset" | "blob";

export interface MediaSourceState {
  url: string | null;
  via: SourceVia | null;
  error: string | null;
}

export interface MediaSource extends MediaSourceState {
  /** Counts up each time the file is loaded again. */
  version: number;
  /** Switch a streamed source to the in-memory path, once. False when that
      is not possible, so the caller shows the error instead. */
  fallback: () => boolean;
  reload: () => void;
}

const NOTHING: MediaSourceState = { url: null, via: null, error: null };
const EMPTY_FILE = "The file is empty. It may still be copying, or an export stopped before it wrote anything.";

/** Resolve a playable URL for `doc`. */
export function useMediaSource(doc: OpenDoc | undefined): MediaSource {
  const path = doc?.path ?? null;
  const raw = doc?.raw ?? "";
  const name = doc?.name ?? "";
  const [state, setState] = useState<MediaSourceState>(NOTHING);
  const [version, setVersion] = useState(0);
  // Keyed by path so opening another file starts from the preferred route.
  const [memoryFor, setMemoryFor] = useState<string | null>(null);
  const forceMemory = path != null && memoryFor === path;
  const size = useRef(0);
  /** Leave the old picture up until the new one is there. */
  const keep = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const mime = mediaMime(path ?? name);
    if (!keep.current) setState(NOTHING);
    keep.current = false;

    const toBlob = (b64: string) => {
      if (!b64) throw new Error(EMPTY_FILE);
      objectUrl = base64ToObjectUrl(b64, mime);
      return objectUrl;
    };

    (async () => {
      if (raw) {
        setState({ url: toBlob(raw), via: "blob", error: null });
        return;
      }
      if (!path) throw new Error("This media has no file to play from.");
      if (isTauri) {
        size.current = (await stat(path)).size;
        if (size.current === 0) throw new Error(EMPTY_FILE);
      }
      if (isTauri && !forceMemory) {
        await mediaAllow(path);
        // The query is ignored by the host. It makes the engine drop what
        // it has cached of the file as it was before.
        const url = convertFileSrc(path) + (version ? `?v=${version}` : "");
        if (!cancelled) setState({ url, via: "asset", error: null });
        return;
      }
      const b64 = await readFileBase64(path);
      if (cancelled) return;
      setState({ url: toBlob(b64), via: "blob", error: null });
    })().catch((e: unknown) => {
      if (!cancelled) setState({ url: null, via: null, error: hostMessage(e) });
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, raw, name, forceMemory, version]);

  const fallback = useCallback(() => {
    if (state.via !== "asset" || !path || size.current > BLOB_LIMIT) return false;
    setMemoryFor(path);
    return true;
  }, [state.via, path]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const streamed = raw ? null : path;
  useEffect(() => {
    if (!streamed) return;
    return watchFile(streamed, () => {
      keep.current = true;
      reload();
    });
  }, [streamed, reload]);

  return { ...state, version, fallback, reload };
}

/** Between two looks at a file that may still be written to. */
const SETTLE_MS = 400;

/**
 * Calls `onNew` when the file at `path` was replaced or written again, or
 * came back after it was gone, once it has kept one size and date for two
 * looks. An export takes minutes to write and is of no use half done.
 * Looks when the project's watcher reports the file, and when the window
 * comes to the front, because files outside the project are not watched.
 */
export function watchFile(path: string, onNew: () => void): () => void {
  if (!isTauri) return () => {};
  let stopped = false;
  let looking = false;
  let again = false;
  let known: string | null | undefined;
  const now = () => stat(path).then((s) => `${s.size} ${s.mtime}`, () => null);

  const look = async () => {
    if (looking) { again = true; return; }
    looking = true;
    let last = await now();
    for (;;) {
      again = false;
      if (known !== undefined && last === known) break;
      await new Promise((done) => setTimeout(done, SETTLE_MS));
      const next = await now();
      if (stopped) return;
      if (next === last && !again) break;
      last = next;
    }
    looking = false;
    if (last === known) return;
    const first = known === undefined;
    known = last;
    // Gone is no reason to stop what still plays.
    if (!first && last !== null) onNew();
  };

  void look();
  const onFocus = () => void look();
  window.addEventListener("focus", onFocus);
  const unlisten = onFileChanged((e) => { if (e.path === path || e.kind === "bulk") void look(); });
  return () => {
    stopped = true;
    window.removeEventListener("focus", onFocus);
    void unlisten.then((stop) => stop());
  };
}

/** What the file's header says is in it. Null until read, or when it cannot be. */
export function useMediaInfo(url: string | null): MediaInfo | null {
  const [known, setKnown] = useState<{ url: string; info: MediaInfo | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void probeUrl(url).then((info) => { if (!cancelled) setKnown({ url, info }); });
    return () => { cancelled = true; };
  }, [url]);
  return known?.url === url ? known?.info ?? null : null;
}

/** Why the element gave up, in words, and what is in the file it gave up on. */
export function useMediaFailure(el: HTMLMediaElement | null, src: MediaSource, doc: Pick<OpenDoc, "path" | "name">) {
  const path = doc.path ?? doc.name;
  const [failed, setFailed] = useState<{ url: string | null; code?: number; missing?: string } | null>(null);
  const failure = failed && failed.url === src.url ? failed : null;
  const info = useMediaInfo(failure ? src.url : null);

  const onError = useCallback(() => {
    const code = el?.error?.code;
    // Streaming refused (network) or rejected (format): the in-memory
    // route is worth one try. On Linux the engine can read the header of a
    // streamed file and still be unable to play from the same address.
    if ((code === 2 || code === 4) && src.fallback()) return;
    const { url } = src;
    setFailed({ url, code });
    if (!doc.path || !isTauri) return;
    stat(doc.path).catch((e: unknown) => {
      setFailed((f) => (f?.url === url ? { ...f, missing: hostMessage(e) } : f));
    });
  }, [el, src, doc.path]);

  const described: MediaErrorInfo | null = !failure ? null
    : failure.missing ? { title: "The file could not be read.", detail: failure.missing }
    : describeMediaError(failure.code, path, info);
  return { failure: described, info, onError };
}

function hostMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  const kind = (e as { kind?: string } | null)?.kind;
  if (kind === "NotFound") return "The file is no longer there. It may have been moved or deleted.";
  if (kind === "PermissionDenied") return "sparkBook is not allowed to read this file.";
  return String((e as { data?: { message?: string } } | null)?.data?.message ?? e ?? "Unknown error");
}

type Platform = "linux" | "mac" | "windows" | "other";

function platform(): Platform {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Windows/i.test(ua)) return "windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "mac";
  if (/Linux|X11/i.test(ua)) return "linux";
  return "other";
}

const CODEC_HELP: Record<Platform, string> = {
  linux:
    "On Linux the webview plays media through GStreamer. Installing gst-plugins-good, " +
    "gst-plugins-bad, gst-plugins-ugly and gst-libav adds most common codecs.",
  mac:
    "macOS plays MP4 and MOV (H.264, HEVC), MP3, AAC, WAV and FLAC. " +
    "MKV, AVI, WMV and most WebM files need another player.",
  windows:
    "Windows plays MP4 (H.264), WebM, MP3, AAC, WAV, FLAC and Ogg. " +
    "HEVC needs the HEVC Video Extensions from the Microsoft Store.",
  other: "The system media engine does not support this format or codec.",
};

export interface MediaErrorInfo { title: string; detail: string }

/** Turn a MediaError code into something a person can act on. `info` is
    what the file's header says, when it could be read. */
export function describeMediaError(code: number | undefined, path: string, info?: MediaInfo | null): MediaErrorInfo {
  const inside = [info?.video && `the picture is ${info.video.name}`, info?.audio && `the sound is ${info.audio.name}`]
    .filter(Boolean).join(" and ").replace(/^t/, "T");
  const ext = (extname(path) || "media").toUpperCase();
  switch (code) {
    case 1:
      return { title: "Playback was stopped.", detail: "Loading was aborted before the file could play." };
    case 2:
      return {
        title: "The file could not be read.",
        detail: "It may have been moved or deleted, or it lives on a drive that is no longer connected.",
      };
    case 3:
      return {
        title: "The file could not be decoded.",
        detail: `It may be damaged or incomplete, or it uses an encoding feature the decoder does not handle.${inside && ` ${inside}.`}`,
      };
    case 4:
      return { title: `This ${ext} file cannot be played here.`, detail: `${inside && `${inside}. `}${CODEC_HELP[platform()]}` };
    default:
      return { title: "Playback failed.", detail: "The media engine reported an error without a reason." };
  }
}
