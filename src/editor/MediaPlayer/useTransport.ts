/* ============================================================
   sparkBook · src/editor/MediaPlayer/useTransport.ts
   Everything the video and audio players do the same way:
   play/seek/shuttle/volume/speed, In and Out and the loop between
   them, remembered volume and position, the transient on-screen
   feedback, and the OS media session (media keys, lock screen).
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OpenDoc } from "@store/documents";
import { formatTimecode } from "@/content/clips";
import type { MediaSnapshot } from "./useMediaElement";
import type { MediaAction } from "./keymap";
import { formatRate, formatTime, lastMoment, stepRate } from "./time";
import { loadPrefs, loadResume, savePrefs, saveResume } from "./prefs";
import { NO_RANGE, recall, remember, useViewState, type MediaRange } from "./session";

export interface SessionMeta {
  title: string;
  artist?: string;
  album?: string;
  /** Object or data URL of cover art. */
  artwork?: string;
}

export interface Bezel { id: number; text: string; icon?: string }

export interface Transport {
  toggle: () => void;
  pause: () => void;
  play: () => void;
  seek: (t: number) => void;
  seekBy: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setRate: (r: number) => void;
  /** Speed the shuttle keys have reached, negative backwards. 0 is off. */
  shuttle: number;
  loop: boolean;
  toggleLoop: () => void;
  range: MediaRange;
  setMark: (edge: "in" | "out", t: number | null) => void;
  clearRange: () => void;
  bezel: Bezel | null;
  flash: (text: string, icon?: string) => void;
  /** Keeps `go` for later and says so while a film is being loaded anew.
      False at any other time, when it can be done at once. */
  hold: (go: () => void) => boolean;
  /** Run a key action shared by both players. False when not handled here. */
  run: (a: MediaAction) => boolean;
}

/** What WebKitGTK gets wrong with what it streams. */
export interface EngineLimits {
  /** Wanted again after its end, a film is copied to disk as a whole.
      Loaded anew, it streams. */
  onceOnly?: boolean;
  /** The engine's own loop stops a film at its end for good. */
  noLoop?: boolean;
}

/** How often the resume position is written while playing, in seconds. */
const RESUME_EVERY = 5;
/** Fastest the shuttle goes. */
const SHUTTLE_MAX = 8;
/** For how long after a pause playback that nobody asked for is undone. */
const STAY_MS = 1000;

/** `range` with one end moved. An end that would pass the other clears it,
    as marking a new In after the old Out does in an editing suite. */
export function moveMark(range: MediaRange, edge: "in" | "out", t: number | null): MediaRange {
  const next = { ...range, [edge]: t };
  if (next.in == null || next.out == null || next.out - next.in >= 0.001) return next;
  return edge === "in" ? { in: t, out: null } : { in: null, out: t };
}

export function useTransport(
  el: HTMLMediaElement | null,
  snap: MediaSnapshot,
  doc: Pick<OpenDoc, "id" | "path">,
  meta: SessionMeta,
  { onceOnly = false, noLoop = false }: EngineLimits,
  /** Time a mark set now belongs at. */
  markTime?: (edge: "in" | "out") => number,
): Transport {
  const { id, path } = doc;
  const [loop, setLoop] = useViewState(id, "loop", false);
  const [range, setRange] = useViewState(id, "range", NO_RANGE);
  const [shuttle, setShuttleState] = useState(0);
  const [bezel, setBezel] = useState<Bezel | null>(null);
  const bezelTimer = useRef<number>(0);
  const bezelId = useRef(0);

  const flash = useCallback((text: string, icon?: string) => {
    window.clearTimeout(bezelTimer.current);
    setBezel({ id: ++bezelId.current, text, icon });
    bezelTimer.current = window.setTimeout(() => setBezel(null), 900);
  }, []);
  useEffect(() => () => window.clearTimeout(bezelTimer.current), []);

  /* ---------- Element setup: remembered volume, speed, pitch ---------- */
  /** Volume to go back to when sound is turned on at zero. */
  const audible = useRef(0.5);
  useEffect(() => {
    if (!el) return;
    const p = loadPrefs();
    if (p.volume > 0) audible.current = p.volume;
    el.volume = p.volume;
    el.muted = p.muted;
    // The default too: loading a source sets the speed back to it.
    el.defaultPlaybackRate = el.playbackRate = recall(id).rate ?? 1;
    // Speed changes should not turn voices into chipmunks.
    el.preservesPitch = true;
    (el as HTMLMediaElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    const onVolume = () => {
      if (el.volume > 0) audible.current = el.volume;
      savePrefs({ volume: el.volume, muted: el.muted });
    };
    el.addEventListener("volumechange", onVolume);
    return () => el.removeEventListener("volumechange", onVolume);
  }, [el, id]);

  /** What was asked of a film while it is loaded anew. Null at other times. */
  const held = useRef<Array<() => void> | null>(null);
  const hold = useCallback((go: () => void) => !!held.current?.push(go), []);
  const anew = useRef(onceOnly);
  anew.current = onceOnly;

  /* ---------- Where the file was left ---------- */
  useEffect(() => {
    if (!el) return;
    let lastSaved = -Infinity;
    let measuring = false;
    // A new source pauses the element without saying so.
    let playing = !el.paused;

    const restore = () => {
      if (playing && el.paused) void el.play().catch(() => {});
      const known = recall(id).time;
      const target = known ?? (path ? loadResume(path, el.duration) : null);
      if (!target) return;
      el.currentTime = Math.min(target, lastMoment(el.duration));
      if (known == null) flash(`Resumed at ${formatTime(target, el.duration)}`, "clock-counter-clockwise");
    };
    const back = () => {
      restore();
      const asked = held.current;
      held.current = null;
      asked?.forEach((go) => go());
    };
    // A recording that was streamed to disk states no length. The engine
    // works it out once it has been asked for something past the end.
    const onMeta = () => {
      if (el.duration !== Infinity) { back(); return; }
      measuring = true;
      el.currentTime = Number.MAX_SAFE_INTEGER;
    };
    const onLength = () => {
      if (!measuring || !Number.isFinite(el.duration)) return;
      measuring = false;
      el.currentTime = 0;
      back();
    };
    const note = () => {
      if (el.readyState < 1 || measuring) return false;
      remember(id, { time: el.currentTime });
      return true;
    };
    const onTime = () => {
      if (note() && path && Math.abs(el.currentTime - lastSaved) >= RESUME_EVERY) {
        lastSaved = el.currentTime;
        saveResume(path, el.currentTime, el.duration);
      }
    };
    const keep = () => { if (note() && path) saveResume(path, el.currentTime, el.duration); };
    const onPlay = () => { playing = true; };
    const letGo = () => { held.current = null; };
    // A failure stops it too, and a file that is whole again plays on.
    const onStop = () => { playing = playing && !!el.error; keep(); };

    // Setting the source again loads it anew, and `back` puts it where it
    // was sent.
    let over = false;
    const onEnded = () => { over = anew.current; onStop(); };
    const onAgain = () => {
      if (!over) return;
      over = false;
      playing = playing || !el.paused;
      remember(id, { time: el.currentTime });
      held.current = [];
      const { src } = el;
      el.src = src;
    };

    if (el.readyState >= 1) onMeta();
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onLength);
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onStop);
    el.addEventListener("ended", onEnded);
    el.addEventListener("seeking", onAgain);
    el.addEventListener("play", onAgain);
    el.addEventListener("error", letGo);
    return () => {
      keep();
      letGo();
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onLength);
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onStop);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("seeking", onAgain);
      el.removeEventListener("play", onAgain);
      el.removeEventListener("error", letGo);
    };
  }, [el, id, path, flash]);

  /* ---------- Loop ---------- */
  const ranged = range.in != null || range.out != null;
  /** Whether the engine starts it over, which leaves no gap. */
  const native = !ranged && !noLoop;
  useEffect(() => { if (el) el.loop = loop && native; }, [el, loop, native]);

  /** Time at the last look, so that playing across Out can be told from
      being put down after it. */
  const seen = useRef(0);
  useEffect(() => {
    const before = seen.current;
    seen.current = snap.time;
    if (!el || !loop || native) return;
    const out = range.out ?? Infinity;
    const crossed = !snap.paused && before < out && snap.time >= out;
    if (!crossed && !snap.ended) return;
    seen.current = el.currentTime = range.in ?? 0;
    if (el.paused) void el.play().catch(() => {});
  }, [el, loop, native, range, snap.time, snap.ended, snap.paused]);

  /* ---------- Shuttle ---------- */
  const shuttling = useRef(0);
  const setShuttle = useCallback((speed: number) => {
    shuttling.current = speed;
    setShuttleState(speed);
  }, []);
  const endShuttle = useCallback(() => {
    if (!el || !shuttling.current) return;
    setShuttle(0);
    el.playbackRate = el.defaultPlaybackRate;
  }, [el, setShuttle]);

  // Engines do not play backwards, so the picture is stepped back by hand.
  useEffect(() => {
    if (!el || shuttle >= 0) return;
    const from = el.currentTime;
    let began = 0;
    let frame = requestAnimationFrame(function tick(now) {
      began ||= now;
      const t = from + (shuttle * (now - began)) / 1000;
      if (t <= 0) { el.currentTime = 0; endShuttle(); return; }
      if (!el.seeking) el.currentTime = t;
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [el, shuttle, endShuttle]);

  // Fast forward ends when playback does, however that came about.
  useEffect(() => {
    if (!el) return;
    const onStop = () => { if (shuttling.current > 0) endShuttle(); };
    el.addEventListener("pause", onStop);
    el.addEventListener("ended", onStop);
    return () => { el.removeEventListener("pause", onStop); el.removeEventListener("ended", onStop); };
  }, [el, endShuttle]);

  /** Paused while a new speed is still taking hold, WebKitGTK plays on by
      itself. */
  const pausedAt = useRef(-Infinity);
  useEffect(() => {
    if (!el) return;
    const onPlay = () => { if (performance.now() - pausedAt.current < STAY_MS) el.pause(); };
    el.addEventListener("play", onPlay);
    return () => el.removeEventListener("play", onPlay);
  }, [el]);

  /* ---------- Actions ---------- */
  const play = useCallback(() => {
    if (!el) return;
    pausedAt.current = -Infinity;
    if (el.ended || el.currentTime >= lastMoment(el.duration)) el.currentTime = 0;
    else if (loop && range.out != null && el.currentTime >= range.out) el.currentTime = range.in ?? 0;
    // AbortError (a newer load or pause won) and NotAllowedError are both
    // outcomes the UI already reflects through the element's state.
    void el.play().catch(() => {});
  }, [el, loop, range]);

  const pause = useCallback(() => {
    if (!el) return;
    if (el.paused) { endShuttle(); return; }
    // The speed goes back once it stands still, see the shuttle above.
    pausedAt.current = performance.now();
    el.pause();
  }, [el, endShuttle]);

  const toggle = useCallback(() => {
    if (!el) return;
    if (shuttling.current || !(el.paused || el.ended)) pause();
    else play();
  }, [el, play, pause]);

  const shuttleBy = useCallback((dir: 1 | -1) => {
    if (!el) return;
    const now = shuttling.current || (el.paused ? 0 : 1);
    const speed = Math.sign(now) === dir ? Math.min(SHUTTLE_MAX, Math.abs(now) * 2) : 1;
    setShuttle(dir * speed);
    if (dir > 0) {
      el.playbackRate = speed === 1 ? el.defaultPlaybackRate : speed;
      if (el.paused) play();
    } else if (!el.paused) {
      el.pause();
    }
    flash(`${dir < 0 ? "Backwards " : ""}${speed}×`, dir < 0 ? "arrow-left" : "arrow-right");
  }, [el, play, setShuttle, flash]);

  const seek = useCallback((t: number) => {
    if (!el || !Number.isFinite(t)) return;
    if (shuttling.current < 0) endShuttle();
    const d = el.duration;
    const clamped = Math.max(0, Number.isFinite(d) ? Math.min(lastMoment(d), t) : t);
    // Told to play on at the very end, WebKitGTK starts the film over.
    if (!loop && clamped >= lastMoment(d)) pause();
    seen.current = clamped;
    el.currentTime = clamped;
  }, [el, endShuttle, loop, pause]);

  const seekBy = useCallback((s: number) => {
    if (!el) return;
    seek(el.currentTime + s);
    flash(`${s > 0 ? "+" : "−"}${Math.abs(s)} s`, s > 0 ? "clock-clockwise" : "clock-counter-clockwise");
  }, [el, seek, flash]);

  const setVolume = useCallback((v: number) => {
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, v));
    if (el.volume > 0) { audible.current = el.volume; el.muted = false; }
  }, [el]);

  const toggleMute = useCallback(() => {
    if (!el) return;
    if (el.muted || el.volume === 0) {
      el.muted = false;
      if (el.volume === 0) el.volume = audible.current;
      flash(`Volume ${Math.round(el.volume * 100)}%`, "speaker-high");
    } else {
      el.muted = true;
      flash("Muted", "speaker-x");
    }
  }, [el, flash]);

  const setRate = useCallback((r: number) => {
    if (!el) return;
    setShuttle(0);
    try {
      el.playbackRate = r;
      el.defaultPlaybackRate = r;
      remember(id, { rate: r });
    } catch {
      /* NotSupportedError: the engine refuses this rate; keep the old one */
    }
  }, [el, id, setShuttle]);

  const toggleLoop = useCallback(() => {
    setLoop(!loop);
    flash(loop ? "Loop off" : ranged ? "Looping In to Out" : "Looping the whole file", "repeat");
  }, [loop, ranged, setLoop, flash]);

  const setMark = useCallback((edge: "in" | "out", t: number | null) => {
    setRange(moveMark(range, edge, t));
  }, [range, setRange]);

  const clearRange = useCallback(() => setRange(NO_RANGE), [setRange]);

  const run = useCallback((a: MediaAction): boolean => {
    if (!el) return false;
    switch (a.type) {
      case "toggle": toggle(); return true;
      case "shuttle": shuttleBy(a.dir); return true;
      case "seekBy": seekBy(a.seconds); return true;
      case "seekFraction":
        if (!Number.isFinite(el.duration)) return false;
        seek(el.duration * a.fraction);
        flash(`${Math.round(a.fraction * 100)}%`);
        return true;
      case "seekEdge":
        seek(a.edge === "start" ? 0 : el.duration);
        return true;
      case "volumeBy": {
        const v = Math.max(0, Math.min(1, Math.round((el.volume + a.delta) * 100) / 100));
        setVolume(v);
        flash(`Volume ${Math.round(v * 100)}%`, v === 0 ? "speaker-x" : v < 0.5 ? "speaker-low" : "speaker-high");
        return true;
      }
      case "mute": toggleMute(); return true;
      case "rate": {
        const r = stepRate(el.defaultPlaybackRate, a.dir);
        setRate(r);
        flash(formatRate(r));
        return true;
      }
      case "loop": toggleLoop(); return true;
      case "mark": {
        if (el.readyState < 1) return false;
        const t = markTime?.(a.edge) ?? el.currentTime;
        setMark(a.edge, t);
        flash(`${a.edge === "in" ? "In" : "Out"} ${formatTimecode(t)}`);
        return true;
      }
      case "clearRange":
        if (!ranged) return false;
        clearRange();
        flash("In and Out cleared");
        return true;
      default: return false;
    }
  }, [el, ranged, toggle, shuttleBy, seekBy, seek, flash, setVolume, toggleMute, setRate, toggleLoop, setMark, clearRange, markTime]);

  /** The same for what is clicked. */
  const clicks = useMemo(() => {
    const patient = <A extends unknown[]>(go: (...a: A) => void) => (...a: A) => { if (!hold(() => go(...a))) go(...a); };
    return { toggle: patient(toggle), pause: patient(pause), play: patient(play), seek: patient(seek), seekBy: patient(seekBy) };
  }, [hold, toggle, pause, play, seek, seekBy]);

  /* ---------- OS media session ---------- */
  useMediaSession(el, meta, clicks);

  return useMemo(() => ({
    ...clicks, hold, setVolume, toggleMute, setRate, shuttle, loop, toggleLoop,
    range, setMark, clearRange, bezel, flash, run,
  }), [clicks, hold, setVolume, toggleMute, setRate, shuttle, loop, toggleLoop, range, setMark, clearRange, bezel, flash, run]);
}

/** The players there are, each with how it takes the media keys, and the one
    that has them. In Studio a song can play on behind a film. */
const players = new Map<HTMLMediaElement, () => void>();
let keys: HTMLMediaElement | null = null;

function useMediaSession(
  el: HTMLMediaElement | null,
  meta: SessionMeta,
  act: { toggle: () => void; seekBy: (s: number) => void; seek: (t: number) => void },
) {
  const actRef = useRef(act);
  actRef.current = act;

  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!el || !ms || typeof MediaMetadata === "undefined") return;
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ["play", () => { if (el.paused) actRef.current.toggle(); }],
      ["pause", () => { if (!el.paused) actRef.current.toggle(); }],
      ["seekbackward", (d) => actRef.current.seekBy(-(d.seekOffset ?? 10))],
      ["seekforward", (d) => actRef.current.seekBy(d.seekOffset ?? 10)],
      ["seekto", (d) => { if (d.seekTime != null) actRef.current.seek(d.seekTime); }],
      ["stop", () => { el.pause(); el.currentTime = 0; }],
    ];
    const sync = () => {
      if (keys !== el) return;
      ms.playbackState = el.paused ? "paused" : "playing";
      if (!Number.isFinite(el.duration) || typeof ms.setPositionState !== "function") return;
      try {
        ms.setPositionState({ duration: el.duration, playbackRate: el.playbackRate, position: Math.min(el.currentTime, el.duration) });
      } catch {
        /* position briefly outside [0, duration] during a source swap */
      }
    };
    const events = ["play", "pause", "seeked", "ratechange", "durationchange"];
    for (const ev of events) el.addEventListener(ev, sync);
    const take = () => {
      keys = el;
      try {
        ms.metadata = new MediaMetadata({
          title: meta.title,
          artist: meta.artist ?? "",
          album: meta.album ?? "",
          artwork: meta.artwork ? [{ src: meta.artwork }] : [],
        });
      } catch {
        /* some engines reject artwork URLs they cannot fetch */
      }
      for (const [action, fn] of handlers) {
        try { ms.setActionHandler(action, fn); } catch { /* action unsupported here */ }
      }
      sync();
    };
    players.set(el, take);
    el.addEventListener("play", take);
    if (!keys || keys.paused) take();
    return () => {
      players.delete(el);
      el.removeEventListener("play", take);
      for (const ev of events) el.removeEventListener(ev, sync);
      if (keys !== el) return;
      keys = null;
      for (const [action] of handlers) {
        try { ms.setActionHandler(action, null); } catch { /* ignore */ }
      }
      ms.metadata = null;
      ms.playbackState = "none";
      [...players.values()].pop()?.();
    };
  }, [el, meta.title, meta.artist, meta.album, meta.artwork]);
}
