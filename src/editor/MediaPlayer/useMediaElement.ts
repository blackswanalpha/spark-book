/* ============================================================
   sparkBook · src/editor/MediaPlayer/useMediaElement.ts
   A React snapshot of an HTMLMediaElement.

   The element is the single source of truth. Events refresh the
   snapshot; while playing, a frame loop refreshes `time` so the
   scrubber moves smoothly rather than in 250 ms `timeupdate` steps.
   ============================================================ */
import { useEffect, useState } from "react";
import { lastMoment } from "./time";

export interface MediaSnapshot {
  paused: boolean;
  ended: boolean;
  time: number;
  duration: number;
  buffered: Array<[number, number]>;
  volume: number;
  muted: boolean;
  rate: number;
  /** Playback wants to advance but is starved of data. */
  waiting: boolean;
  /** Metadata has loaded: duration and dimensions are known. */
  ready: boolean;
  error: MediaError | null;
  width: number;
  height: number;
}

export const EMPTY_SNAPSHOT: MediaSnapshot = {
  paused: true, ended: false, time: 0, duration: NaN, buffered: [],
  volume: 1, muted: false, rate: 1, waiting: false, ready: false, error: null,
  width: 0, height: 0,
};

const EVENTS = [
  "play", "pause", "playing", "ended", "timeupdate", "durationchange", "loadedmetadata",
  "loadeddata", "canplay", "canplaythrough", "progress", "volumechange", "ratechange",
  "waiting", "stalled", "seeking", "seeked", "error", "emptied", "resize",
] as const;

/** A clock that moved this recently is running. */
const MOVES_MS = 250;
/** How long after a seek the picture may take to go on. It goes on within
    300 ms on a busy machine, or not at all. */
const STUCK_MS = 800;
/** For how long the clock has to stand still then. */
const STILL_MS = 400;

/** Now and then WebKitGTK stays on the frame it was sent to while it says
    that it plays. Asked again, it goes on. What it says of the data it has
    is no help: a streamed film plays all along with none ahead. */
function keepGoing(el: HTMLMediaElement): () => void {
  let timer = 0;
  const plays = () => !el.paused && !el.ended && !el.seeking && el.readyState >= 2;
  const onSeeked = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const at = el.currentTime;
      timer = window.setTimeout(() => {
        if (!plays() || el.currentTime !== at) return;
        el.pause();
        void el.play().catch(() => {});
      }, STILL_MS);
    }, STUCK_MS - STILL_MS);
  };
  el.addEventListener("seeked", onSeeked);
  return () => { window.clearTimeout(timer); el.removeEventListener("seeked", onSeeked); };
}

function ranges(tr: TimeRanges): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < tr.length; i++) out.push([tr.start(i), tr.end(i)]);
  return out;
}

/** At the last moment of a file, its clock has run out. */
const clock = (el: HTMLMediaElement) => (el.currentTime >= lastMoment(el.duration) ? el.duration : el.currentTime);

export function readSnapshot(el: HTMLMediaElement): MediaSnapshot {
  const video = el as HTMLVideoElement;
  return {
    paused: el.paused,
    ended: el.ended,
    time: clock(el),
    duration: el.duration,
    buffered: ranges(el.buffered),
    volume: el.volume,
    muted: el.muted,
    rate: el.playbackRate,
    waiting: !el.paused && !el.ended && !el.error && (el.seeking || el.readyState < 3),
    ready: el.readyState >= 1,
    error: el.error,
    width: video.videoWidth ?? 0,
    height: video.videoHeight ?? 0,
  };
}

export function useMediaElement(el: HTMLMediaElement | null): MediaSnapshot {
  const [snap, setSnap] = useState<MediaSnapshot>(EMPTY_SNAPSHOT);

  useEffect(() => {
    if (!el) { setSnap(EMPTY_SNAPSHOT); return; }
    let frame = 0;
    let time = el.currentTime;
    let moved = -Infinity;
    const tick = () => {
      if (el.currentTime !== time) {
        time = el.currentTime;
        moved = el.seeking ? -Infinity : performance.now();
        setSnap((s) => ({ ...s, time: clock(el), waiting: s.waiting && el.seeking }));
      }
      frame = requestAnimationFrame(tick);
    };
    const refresh = () => {
      const next = readSnapshot(el);
      // WebKitGTK plays a streamed file on and still says it has no data
      // ahead. A clock that goes says more.
      if (next.waiting && !el.seeking && performance.now() - moved < MOVES_MS) next.waiting = false;
      // Loaded anew it is the same film, so its clock and size stay up.
      setSnap((s) => (next.ready || next.error || !s.ready ? next : { ...next, ready: true, time: s.time, duration: s.duration, width: s.width, height: s.height }));
      cancelAnimationFrame(frame);
      if (!next.paused && !next.ended) frame = requestAnimationFrame(tick);
    };
    refresh();
    for (const ev of EVENTS) el.addEventListener(ev, refresh);
    const letGo = keepGoing(el);
    return () => {
      letGo();
      cancelAnimationFrame(frame);
      for (const ev of EVENTS) el.removeEventListener(ev, refresh);
      // An element that is only dropped keeps its decoder and its hold on
      // the file until it is collected. Asked later, because React runs
      // effects twice in development with the element still in place.
      window.setTimeout(() => {
        if (el.isConnected) return;
        el.removeAttribute("src");
        el.load();
      });
    };
  }, [el]);

  return snap;
}
