/* ============================================================
   sparkBook · src/editor/MediaPlayer/source.ts
   Where the <video>/<audio> element gets its bytes.

   Order of preference:
   1. Bytes already in the document (browser mock, restored
      checkpoint) → blob URL.
   2. Tauri → an address of the host's for this one file. The engine
      streams it with range requests, so a 4 GB film opens as fast
      as a 4 MB one and seeks anywhere.
   3. Otherwise, or when the engine rejects that address, read the
      file through the host and play it from a blob URL, provided
      it is small enough to hold in memory.

   A file that is written again while it is open is loaded again once
   it has stopped growing.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isTauri, mediaMime, mediaUrl, readFileBase64, stat, extname } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { base64ToObjectUrl, formatBytes } from "@lib/binary";
import type { OpenDoc } from "@store/documents";
import { probeUrl, type MediaInfo } from "./probe";

/** Largest file played from memory when streaming is unavailable. */
export const BLOB_LIMIT = 256 * 1024 * 1024;

/** How much the engine reads of a file before it plays. An Ogg file says at
    its end how long it is, and with no more than its head WebKitGTK takes a
    song of a minute and a half for two seconds, or for none. */
export const preloadOf = (name: string) => (mediaMime(name).endsWith("/ogg") ? "auto" : "metadata");

export type SourceVia = "stream" | "blob";

export interface MediaSourceState {
  /** For the media element. */
  url: string | null;
  /** The same bytes for `fetch`, which may not read a streamed `url`. */
  bytes: string | null;
  via: SourceVia | null;
  /** In bytes, or 0 when not known. */
  size: number;
  /** From the host's own server, which means that WebKitGTK plays it. */
  served: boolean;
  error: string | null;
}

export interface MediaSource extends MediaSourceState {
  /** Counts up each time the file is loaded again. */
  version: number;
  /** Switch a streamed source to the in-memory path, once. False when that
      is not possible, so the caller shows the error instead. */
  fallback: () => boolean;
  reload: () => void;
  /** Look whether the file on disk is another one by now, and load it. */
  recheck: () => void;
}

const NOTHING: MediaSourceState = { url: null, bytes: null, via: null, size: 0, served: false, error: null };
const EMPTY_FILE = "The file is empty. It may still be copying, or an export stopped before it wrote anything.";

/** Resolve a playable URL for `doc`. */
export function useMediaSource(doc: OpenDoc | undefined): MediaSource {
  const path = doc?.path ?? null;
  const raw = doc?.raw ?? "";
  const name = doc?.name ?? "";
  const [state, setState] = useState<MediaSourceState>(NOTHING);
  const [version, setVersion] = useState(0);
  // For this version of this file. The next one starts from the preferred route.
  const loaded = `${version} ${path}`;
  const [memoryFor, setMemoryFor] = useState<string | null>(null);
  const forceMemory = memoryFor === loaded;
  /** Leave the old picture up until the new one is there. */
  const keep = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const mime = mediaMime(path ?? name);
    if (!keep.current) setState(NOTHING);
    keep.current = false;

    const fromMemory = (b64: string, size = 0) => {
      if (!b64) throw new Error(EMPTY_FILE);
      objectUrl = base64ToObjectUrl(b64, mime);
      setState({ ...NOTHING, url: objectUrl, bytes: objectUrl, via: "blob", size });
    };

    (async () => {
      if (raw) {
        fromMemory(raw);
        return;
      }
      if (!path) throw new Error("This media has no file to play from.");
      let size = 0;
      if (isTauri) {
        size = (await stat(path)).size;
        if (size === 0) throw new Error(EMPTY_FILE);
      }
      if (isTauri && !forceMemory) {
        const url = await mediaUrl(path).catch((e: unknown) => {
          if (size > BLOB_LIMIT) throw new Error(`The file could not be streamed from disk (${hostMessage(e)}). ${tooLarge(size)}`);
          return null;
        });
        if (url) {
          // The query is ignored by the host. It makes the engine drop what
          // it has cached of the file as it was before.
          const again = version ? `?v=${version}` : "";
          const bytes = convertFileSrc(path);
          if (!cancelled) setState({ url: url + again, bytes: bytes + again, via: "stream", size, served: url !== bytes, error: null });
          return;
        }
      }
      const b64 = await readFileBase64(path);
      if (!cancelled) fromMemory(b64, size);
    })().catch((e: unknown) => {
      if (!cancelled) setState({ ...NOTHING, error: hostMessage(e) });
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, raw, name, forceMemory, version]);

  const fallback = useCallback(() => {
    if (state.via !== "stream" || !path || state.size > BLOB_LIMIT) return false;
    // The same element goes on, so that it still knows whether it played.
    keep.current = true;
    setMemoryFor(loaded);
    return true;
  }, [state.via, state.size, path, loaded]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const streamed = raw ? null : path;
  const watch = useRef<ReturnType<typeof watchFile> | null>(null);
  useEffect(() => {
    if (!streamed) return;
    const watching = watch.current = watchFile(streamed, () => {
      keep.current = true;
      reload();
    });
    return () => { watching.stop(); watch.current = null; };
  }, [streamed, reload]);
  const recheck = useCallback(() => watch.current?.look(), []);

  return { ...state, version, fallback, reload, recheck };
}

/** Between two looks at a file that may still be written to. An encoder
    can take most of this to fill the next block. */
const SETTLE_MS = 1000;

/**
 * Calls `onNew` when the file at `path` was replaced or written again, or
 * came back after it was gone, once it has kept one size and date for two
 * looks. An export takes minutes to write and is of no use half done.
 * Looks when the project's watcher reports the file, and when the window
 * comes to the front, because files outside the project are not watched.
 */
export function watchFile(path: string, onNew: () => void): { stop: () => void; look: () => void } {
  if (!isTauri) return { stop: () => {}, look: () => {} };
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

  const onFocus = () => void look();
  onFocus();
  window.addEventListener("focus", onFocus);
  const unlisten = onFileChanged((e) => { if (e.path === path || e.kind === "bulk") void look(); });
  return {
    look: onFocus,
    stop: () => {
      stopped = true;
      window.removeEventListener("focus", onFocus);
      void unlisten.then((stop) => stop());
    },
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
  const [failed, setFailed] = useState<{ url: string | null; code?: number; missing?: string; writing?: boolean } | null>(null);
  const failure = failed && failed.url === src.url ? failed : null;
  const info = useMediaInfo(failure ? src.bytes : null);

  const onError = useCallback(() => {
    const code = el?.error?.code;
    const { url, size } = src;
    const giveUp = () => {
      // Streaming refused (network) or rejected (format): the in-memory
      // route is worth one try.
      if ((code !== 2 && code !== 4) || !src.fallback()) setFailed({ url, code });
    };
    if (!doc.path || !isTauri) { giveUp(); return; }
    stat(doc.path).then((now) => {
      // Something is writing over the file under the player.
      if (size && now.size !== size) {
        setFailed({ url, code, writing: true });
        src.recheck();
      } else giveUp();
    }, (e: unknown) => setFailed({ url, code, missing: hostMessage(e) }));
  }, [el, src, doc.path]);

  const described: MediaErrorInfo | null = !failure ? null
    : failure.writing ? { title: "The file is being written.", detail: "It plays again as soon as that is done.", passing: true }
    : failure.missing ? { title: "The file could not be read.", detail: failure.missing }
    : describeMediaError(failure.code, path, info, { decodes: !!el && decodes(el, info), streamed: src.via === "stream", size: src.size });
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

/** How to ask the engine whether it has the decoder. */
const TYPES: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.640028"', hevc: 'video/mp4; codecs="hvc1.1.6.L93.B0"', av1: 'video/mp4; codecs="av01.0.08M.08"',
  vp8: 'video/webm; codecs="vp8"', vp9: 'video/webm; codecs="vp9"', aac: 'audio/mp4; codecs="mp4a.40.2"', mp3: "audio/mpeg",
  opus: 'audio/webm; codecs="opus"', vorbis: 'audio/webm; codecs="vorbis"', flac: "audio/flac", pcm: "audio/wav",
};

/** Whether the engine has a decoder for all that is in the file. */
function decodes(el: HTMLMediaElement, info: MediaInfo | null): boolean {
  const inside = [info?.video, info?.audio].filter((c) => c != null);
  return inside.length > 0 && inside.every((c) => !!TYPES[c.codec] && el.canPlayType(TYPES[c.codec]) !== "");
}

const tooLarge = (size: number) => `At ${formatBytes(size)} it is too large to play from memory instead, where the limit is ${formatBytes(BLOB_LIMIT)}.`;

export interface MediaErrorInfo {
  title: string;
  detail: string;
  /** It ends by itself, so there is nothing to do about it. */
  passing?: boolean;
  /** A copy in another format would play. */
  format?: boolean;
}

/** Turn a MediaError code into something a person can act on. `info` is
    what the file's header says, when it could be read. `found` is what is
    known besides: that the decoders are there, and how the file was played. */
export function describeMediaError(
  code: number | undefined, path: string, info?: MediaInfo | null,
  found: { decodes?: boolean; streamed?: boolean; size?: number } = {},
): MediaErrorInfo {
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
        format: true,
      };
    case 4:
      if (info?.unfinished) {
        return {
          title: `This ${ext} file is incomplete.`,
          detail: "The index that belongs at its end is missing. It may still be copying, or an export has not finished or stopped early.",
        };
      }
      if (found.decodes) {
        return {
          title: `This ${ext} file cannot be played here.`,
          detail: found.streamed && (found.size ?? 0) > BLOB_LIMIT
            ? `${inside}, which can be played here, but the file could not be streamed from disk. ${tooLarge(found.size!)}`
            : `${inside}, which can be played here, so the file itself is probably damaged or incomplete.`,
        };
      }
      return { title: `This ${ext} file cannot be played here.`, detail: `${inside && `${inside}. `}${CODEC_HELP[platform()]}`, format: true };
    default:
      return { title: "Playback failed.", detail: "The media engine reported an error without a reason." };
  }
}
