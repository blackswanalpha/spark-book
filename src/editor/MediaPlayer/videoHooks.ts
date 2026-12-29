/* ============================================================
   sparkBook · src/editor/MediaPlayer/videoHooks.ts
   Video-only behaviour: subtitles, scrubber thumbnails, frames,
   fullscreen and picture-in-picture.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { isTauri, openFileDialog, readDir, readFileBase64 } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { basename } from "@store/documents";
import { base64ToBytes } from "@lib/binary";
import {
  decodeSubtitleBytes, findSidecars, parseSubtitles, subtitleEncoding, SUBTITLE_EXTENSIONS,
  type Cue, type SubtitleEncoding, type SubtitleTrack,
} from "./subtitles";
import { dirOf, sibling } from "./paths";
import { useViewState } from "./session";
import type { VideoInfo } from "./probe";
import { estimateFps, evenStart, frameIndex, lastMoment } from "./time";

/* ---------- Subtitles ---------- */

interface SubtitleFile { path: string; cues: Cue[]; encoding: SubtitleEncoding; error: string | null }

export interface SubtitleState {
  tracks: SubtitleTrack[];
  active: string | null;
  cues: Cue[];
  encoding: SubtitleEncoding;
  /** Seconds added to every cue. Positive shows subtitles later. */
  delay: number;
  error: string | null;
  select: (path: string | null) => void;
  setDelay: (s: number) => void;
  /** Captions key: off when on, back to the last track when off. */
  toggle: () => boolean;
  addFromDialog: () => Promise<void>;
}

const NO_CUES: Cue[] = [];

async function loadSubtitles(path: string): Promise<SubtitleFile> {
  try {
    const bytes = base64ToBytes(await readFileBase64(path));
    const cues = parseSubtitles(decodeSubtitleBytes(bytes));
    return { path, cues, encoding: subtitleEncoding(bytes), error: cues.length ? null : "No subtitle cues were found in this file." };
  } catch {
    return { path, cues: NO_CUES, encoding: "utf-8", error: "The subtitle file could not be read." };
  }
}

export function useSubtitles(docId: string, videoPath: string | null): SubtitleState {
  const [beside, setBeside] = useState<SubtitleTrack[]>([]);
  const [loaded, setLoaded] = useViewState(docId, "loaded", []);
  const [chosen, choose] = useViewState(docId, "subtitle", undefined);
  const [delay, setDelay] = useViewState(docId, "subtitleDelay", 0);
  const [file, setFile] = useState<SubtitleFile | null>(null);
  const lastActive = useRef<string | null>(null);

  const tracks = useMemo(
    () => [...beside, ...loaded.filter((l) => !beside.some((b) => b.path === l.path))],
    [beside, loaded],
  );
  const active = chosen === undefined ? beside[0]?.path ?? null : chosen;
  if (active) lastActive.current = active;

  // Sidecar discovery: film.srt, film.en.vtt … next to the video.
  useEffect(() => {
    if (!videoPath) return;
    let cancelled = false;
    readDir(dirOf(videoPath))
      .then((entries) => {
        if (cancelled) return;
        const names = entries.filter((e) => e.isFile).map((e) => e.name);
        setBeside(findSidecars(basename(videoPath), names)
          .map((s) => ({ path: sibling(videoPath, s.name), label: s.label })));
      })
      .catch(() => { /* unreadable folder: no sidecars, not an error */ });
    return () => { cancelled = true; };
  }, [videoPath]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const read = () => void loadSubtitles(active).then((f) => { if (!cancelled) setFile(f); });
    read();
    // Subtitles are corrected while watching them.
    const unlisten = onFileChanged((e) => { if (e.path === active && e.kind !== "removed") read(); });
    return () => { cancelled = true; void unlisten.then((stop) => stop()); };
  }, [active]);

  const toggle = useCallback(() => {
    if (active) { choose(null); return true; }
    const next = lastActive.current ?? tracks[0]?.path ?? null;
    if (!next) return false;
    choose(next);
    return true;
  }, [active, tracks, choose]);

  const addFromDialog = useCallback(async () => {
    const picked = await openFileDialog({
      filters: [{ name: "Subtitles", extensions: [...SUBTITLE_EXTENSIONS] }],
    });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    if (!loaded.some((x) => x.path === path)) setLoaded([...loaded, { path, label: basename(path) }]);
    choose(path);
  }, [loaded, setLoaded, choose]);

  const shown = active && file?.path === active ? file : null;
  return {
    tracks, active, delay, setDelay, toggle, addFromDialog, select: choose,
    cues: shown?.cues ?? NO_CUES, encoding: shown?.encoding ?? "utf-8", error: shown?.error ?? null,
  };
}

/* ---------- Scrubber thumbnails ---------- */

/**
 * The frame under the pointer, for the scrubber tooltip: a second, muted
 * <video> on the same URL, so the main picture never moves. It is put in
 * the tooltip itself. A copy on a canvas stays empty in WebKitGTK when the
 * graphics card decodes the film. Requests are coalesced: while one seek
 * is in flight only the latest hover position is kept.
 */
export function useThumbnailer(url: string | null) {
  const s = useRef({
    video: null as HTMLVideoElement | null,
    box: null as HTMLElement | null,
    want: null as number | null,
    inFlight: null as number | null,
    shown: null as number | null,
  });
  const [failed, setFailed] = useState<string | null>(null);

  const next = useCallback(() => {
    const st = s.current;
    const v = st.video;
    if (!v || st.inFlight != null || st.want == null || v.readyState < 1) return;
    // Until the first frame is there, and when the tooltip comes back, what
    // it holds is of another time.
    if (st.shown === st.want) { v.classList.add("is-there"); return; }
    st.inFlight = st.want;
    v.currentTime = st.want;
  }, []);

  useEffect(() => {
    const st = s.current;
    return () => {
      if (st.video) {
        st.video.remove();
        st.video.removeAttribute("src");
        st.video.load();
      }
      Object.assign(st, { video: null, want: null, inFlight: null, shown: null });
    };
  }, [url]);

  const ensure = useCallback(() => {
    const st = s.current;
    if (st.video || !url) return;
    const v = document.createElement("video");
    v.muted = true;
    // "auto" makes WebKitGTK copy the whole film into /var/tmp first.
    v.preload = "metadata";
    v.playsInline = true;
    v.addEventListener("loadedmetadata", next);
    v.addEventListener("seeked", () => {
      if (st.inFlight != null) {
        st.shown = st.inFlight;
        st.inFlight = null;
        v.classList.add("is-there");
      }
      next();
    });
    v.addEventListener("error", () => setFailed(url));
    v.src = url;
    st.video = v;
    st.box?.append(v);
  }, [url, next]);

  const request = useCallback((t: number, duration: number) => {
    if (!url || failed === url) return;
    const step = duration > 1800 ? 5 : duration > 300 ? 2 : duration > 60 ? 1 : 0.25;
    s.current.want = Math.min(Math.max(0, duration - 0.05), Math.round(t / step) * step);
    ensure();
    next();
  }, [url, failed, ensure, next]);

  const setTarget = useCallback((box: HTMLElement | null) => {
    const { video } = s.current;
    s.current.box = box;
    if (!box || !video) return;
    video.classList.remove("is-there");
    box.append(video);
  }, []);

  return { available: !!url && failed !== url, request, setTarget };
}

/* ---------- Frames ---------- */

type FrameMeta = { mediaTime: number };
type RvfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: FrameMeta) => void) => number;
  cancelVideoFrameCallback?: (h: number) => void;
};

/** Frames looked at to measure the rate. */
const MEASURE = 40;
/** Longest a seek is waited for while stepping. */
const STEP_WAIT_MS = 500;

export interface Frames {
  /** Frames a second: as the file states, or measured while it plays. */
  fps: number | null;
  /** Start of the frame on screen, in seconds. */
  now: () => number;
  step: (dir: 1 | -1) => void;
}

/**
 * The frame on screen and the way to the next one. `currentTime` says
 * where playback is, which is anywhere inside a frame, and a seek to the
 * very edge of a frame may land on either side of it. So steps aim at the
 * middle of a frame.
 *
 * What the engine says of a frame is when it starts, except in WebKitGTK
 * after a seek: there it is the time that was asked for. So where a frame
 * starts comes from the file's own list, or from its rate. Without a list
 * a step looks at which frame came up, because where frames differ in
 * length the middle of the next can still be this one.
 */
export function useFrames(video: HTMLVideoElement | null, file: Pick<VideoInfo, "fps" | "starts"> | null): Frames {
  const [measured, setMeasured] = useState<number | null>(null);
  const fps = file?.fps ?? measured;
  const starts = file?.starts;
  const shown = useRef<number | null>(null);
  /** What `shown` holds is only the time of a seek. */
  const sought = useRef(false);
  const onShown = useRef<(() => void) | null>(null);

  useEffect(() => {
    setMeasured(null);
    shown.current = null;
    const v = video as RvfcVideo | null;
    if (!v || typeof v.requestVideoFrameCallback !== "function") return;
    let handle = 0;
    let times: number[] = [];
    let seeked = false;
    const onFrame = (_: number, meta: FrameMeta) => {
      shown.current = meta.mediaTime;
      sought.current = seeked && Math.abs(meta.mediaTime - v.currentTime) < 0.001;
      seeked = v.seeking;
      onShown.current?.();
      if (v.paused || v.seeking) times = [];
      else if (times.length < MEASURE) {
        times.push(meta.mediaTime);
        if (times.length >= 9) setMeasured(estimateFps(times));
      }
      handle = v.requestVideoFrameCallback!(onFrame);
    };
    handle = v.requestVideoFrameCallback(onFrame);
    const forget = () => { shown.current = null; };
    const onSeek = () => { seeked = true; };
    v.addEventListener("emptied", forget);
    v.addEventListener("seeking", onSeek);
    return () => {
      v.cancelVideoFrameCallback?.(handle);
      v.removeEventListener("emptied", forget);
      v.removeEventListener("seeking", onSeek);
    };
  }, [video]);

  const length = 1 / (fps ?? 30);
  const now = useCallback(() => {
    if (!video) return 0;
    const at = video.currentTime;
    const start = shown.current;
    // Mid-seek the frame on screen is still the old one. The clock can stop
    // a little before the frame that came up last.
    const known = start != null && at > start - 0.1 && at - start < 1.1 && !video.seeking;
    const t = known ? start : at;
    if (starts) return starts[frameIndex(starts, t)];
    return fps && (!known || sought.current) ? evenStart(t, fps) : t;
  }, [video, starts, fps]);

  const queue = useRef(0);
  const stepping = useRef(false);
  const step = useCallback((dir: 1 | -1) => {
    if (!video || video.readyState < 1) return;
    video.pause();
    queue.current = Math.max(-3, Math.min(3, queue.current + dir));
    if (stepping.current) return;
    stepping.current = true;

    const land = (t: number) => new Promise<void>((done) => {
      const finish = () => {
        window.clearTimeout(timer);
        onShown.current = null;
        done();
      };
      const timer = window.setTimeout(finish, STEP_WAIT_MS);
      onShown.current = finish;
      video.currentTime = t;
    });
    const one = async (way: number) => {
      const from = shown.current;
      const base = now();
      if (starts) {
        const next = frameIndex(starts, base) + way;
        const end = starts[next + 1] ?? video.duration;
        await land(next < 0 ? 0 : next < starts.length ? (starts[next] + end) / 2 : lastMoment(video.duration));
        return;
      }
      for (let tries = 0; tries < 8; tries++) {
        const t = way > 0 ? base + (tries + 1.5) * length : base - (tries + 0.5) * length;
        if (t < 0 || t > video.duration) {
          if (tries === 0) await land(Math.max(0, Math.min(lastMoment(video.duration), t)));
          return;
        }
        await land(t);
        if (from == null || shown.current !== from) return;
      }
    };
    void (async () => {
      while (queue.current && video.isConnected) {
        const way = Math.sign(queue.current);
        queue.current -= way;
        await one(way);
      }
      queue.current = 0;
      stepping.current = false;
    })();
  }, [video, starts, length, now]);

  return useMemo(() => ({ fps, now, step }), [fps, now, step]);
}

/* ---------- Fullscreen ---------- */

/** Put the window in fullscreen. Resolves to what puts it back as it was.
    `onLeft` runs when the window leaves fullscreen some other way. */
async function windowFullscreen(onLeft: () => void): Promise<() => void> {
  if (!isTauri) return () => {};
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    const before = await win.isFullscreen();
    if (!before) await win.setFullscreen(true);
    let entered = before;
    const unlisten = await win.onResized(() => {
      void win.isFullscreen().then((on) => {
        if (on) entered = true;
        else if (entered) onLeft();
      });
    });
    return () => {
      unlisten();
      if (!before) void win.setFullscreen(false);
    };
  } catch {
    /* permission missing or unsupported: the in-window fallback still works */
    return () => {};
  }
}

/**
 * Element fullscreen where the engine grants it. Where it does not
 * (some webviews ship with it disabled) the player covers the whole
 * window instead and, under Tauri, the window itself goes fullscreen.
 */
export function useFullscreen(ref: RefObject<HTMLElement>) {
  const [native, setNative] = useState(false);
  const [pseudo, setPseudo] = useState(false);

  useEffect(() => {
    const onChange = () => setNative(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [ref]);

  useEffect(() => {
    if (!pseudo) return;
    document.documentElement.classList.add("mp-pseudo-fs");
    const restore = windowFullscreen(() => setPseudo(false));
    // On the document: nothing else can be clicked, so a player that lost
    // the keyboard would have no way out.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setPseudo(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("mp-pseudo-fs");
      void restore.then((back) => back());
    };
  }, [pseudo]);

  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setPseudo(false);
  }, []);

  const toggle = useCallback(async () => {
    if (native || pseudo) { exit(); return; }
    const el = ref.current;
    if (el && typeof el.requestFullscreen === "function" && document.fullscreenEnabled !== false) {
      try { await el.requestFullscreen(); return; } catch { /* refused: use the fallback */ }
    }
    setPseudo(true);
  }, [native, pseudo, exit, ref]);

  return useMemo(() => ({ active: native || pseudo, pseudo, toggle, exit }), [native, pseudo, toggle, exit]);
}

/* ---------- Picture in picture ---------- */

type WebkitVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

export function usePictureInPicture(video: HTMLVideoElement | null) {
  const [active, setActive] = useState(false);
  const v = video as WebkitVideo | null;
  const standard = !!v && !!document.pictureInPictureEnabled && typeof v.requestPictureInPicture === "function";
  const webkit = !!v && typeof v.webkitSupportsPresentationMode === "function" && v.webkitSupportsPresentationMode("picture-in-picture");

  useEffect(() => {
    if (!v) return;
    const on = () => setActive(true);
    const off = () => setActive(false);
    const wk = () => setActive(v.webkitPresentationMode === "picture-in-picture");
    v.addEventListener("enterpictureinpicture", on);
    v.addEventListener("leavepictureinpicture", off);
    v.addEventListener("webkitpresentationmodechanged", wk);
    return () => {
      v.removeEventListener("enterpictureinpicture", on);
      v.removeEventListener("leavepictureinpicture", off);
      v.removeEventListener("webkitpresentationmodechanged", wk);
      // The window would outlive the tab, with nothing left to play in it.
      if (document.pictureInPictureElement === v && !v.isConnected) void document.exitPictureInPicture().catch(() => {});
      setActive(false);
    };
  }, [v]);

  const toggle = useCallback(async () => {
    if (!v) return;
    try {
      if (standard) {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await v.requestPictureInPicture();
      } else if (webkit) {
        v.webkitSetPresentationMode?.(v.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
      }
    } catch {
      /* metadata not loaded yet, or the engine refused */
    }
  }, [v, standard, webkit]);

  return { supported: standard || webkit, active, toggle };
}
