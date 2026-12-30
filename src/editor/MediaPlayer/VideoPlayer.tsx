/* ============================================================
   sparkBook · src/editor/MediaPlayer/VideoPlayer.tsx
   The video surface.

   The <video> element owns playback state; React mirrors it. The
   controls, menus and overlays all live inside the player root so
   they come along into fullscreen.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OpenDoc } from "@store/documents";
import { Icon } from "@ui/Icon";
import { Button } from "@ui/Button";
import { isTauri, openWithOS, extname, mediaMime } from "@bridge/commands";
import { fromFolderOf } from "./paths";
import { BLOB_LIMIT, preloadOf, useMediaSource, useMediaInfo, useMediaFailure, type MediaErrorInfo } from "./source";
import type { MediaAction } from "./keymap";
import type { MediaInfo } from "./probe";
import { useMediaElement } from "./useMediaElement";
import { useTransport } from "./useTransport";
import { formatRate, formatRemaining, formatTime, lastMoment } from "./time";
import { cuesAt } from "./subtitles";
import { loadPrefs, savePrefs, type SubtitleSize } from "./prefs";
import { useViewState } from "./session";
import {
  useSubtitles, useThumbnailer, useFrames, useFullscreen, usePictureInPicture,
} from "./videoHooks";
import type { ExportRequest } from "./exports";
import { useDesk } from "./useDesk";
import { Desk, type CropSettings } from "./Desk";
import { CropGuide } from "./CropGuide";
import {
  Seekbar, VolumeControl, MenuPanel, MenuItem, SpeedList, BezelView, ErrorPanel,
  ShortcutSheet, StateIcon, useChanged, actionFor, keepFocusOnPlayer, useKeepFocus, usePlayerWidths, useTabbedRing,
} from "./parts";
import { AskForButton } from "../shared/AskFor";

type Menu = "speed" | "subs" | "settings";

/** Controls hide after this long without pointer or key activity. */
const IDLE_MS = 2500;
/** Caption height as a share of the picture height. */
const SUB_SCALE: Record<SubtitleSize, number> = { s: 0.04, m: 0.052, l: 0.068 };
/** Where captions stand: this share of the height from the bottom, or as
    many pixels while the controls are under them. */
const SUB_REST = 0.06;
const SUB_CLEAR = 74;

export function VideoPlayer({ doc }: { doc: OpenDoc }) {
  const src = useMediaSource(doc);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const snap = useMediaElement(video);
  const { failure, info: unplayable, onError } = useMediaFailure(video, src, doc);
  // ffmpeg reads much that the engine cannot play, so exports work for both.
  const playable = useMediaInfo(snap.ready ? src.bytes : null);
  const info = playable ?? unplayable;
  const frames = useFrames(video, info?.video ?? null);
  const meta = useMemo(() => ({ title: doc.name }), [doc.name]);
  // At the very end the last frame is still up. Out goes after it.
  const markTime = useCallback((edge: "in" | "out") => (
    edge === "out" && video && video.currentTime >= lastMoment(video.duration) ? video.duration : Math.floor(frames.now() * 1000 + 1e-3) / 1000
  ), [video, frames]);
  const t = useTransport(video, snap, doc, meta, { onceOnly: src.served && src.size > BLOB_LIMIT, noLoop: src.served }, markTime);
  const subs = useSubtitles(doc.id, doc.path);
  const thumbs = useThumbnailer(snap.width ? src.url : null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(rootRef);
  const pip = usePictureInPicture(video);

  const [menu, setMenu] = useState<Menu | null>(null);
  const [help, setHelp] = useState(false);
  const [stats, setStats] = useState(false);
  const [fill, setFill] = useViewState(doc.id, "fill", false);
  const [remaining, setRemaining] = useViewState(doc.id, "remaining", false);
  const [subSize, setSubSize] = useState<SubtitleSize>(() => loadPrefs().subtitleSize);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const stageRef = useRef<HTMLDivElement>(null);

  // The player has the keyboard from the start, so Space works straight away.
  useKeepFocus(rootRef);
  useTabbedRing(rootRef);
  const screenRef = usePlayerWidths(rootRef);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- Desk ---------- */
  const [framing, setFraming] = useViewState(doc.id, "framing", "crop");
  const [cropAt, setCropAt] = useViewState(doc.id, "cropAt", 0.5);
  const [guide, setGuide] = useViewState(doc.id, "guide", null);
  const crop = useMemo<CropSettings>(
    () => ({ framing, setFraming, at: cropAt, setAt: setCropAt, guide, setGuide }),
    [framing, setFraming, cropAt, setCropAt, guide, setGuide],
  );
  const width = snap.width || info?.video?.width || null;
  const height = snap.height || info?.video?.height || null;
  const duration = Number.isFinite(snap.duration) ? snap.duration : null;
  const request = useMemo<ExportRequest>(() => ({
    media: "video", name: doc.name, duration, width, height,
    codecs: info && { video: info.video?.codec ?? null, audio: info.audio?.codec ?? null, reorders: info.video?.reorders },
    range: t.range, frame: 0, framing, cropAt,
    subtitles: subs.active ? {
      path: fromFolderOf(subs.active, doc.path),
      delay: subs.delay,
      charset: subs.encoding === "windows-1252" ? subs.encoding : undefined,
    } : null,
  }), [doc.name, doc.path, duration, width, height, info, t.range, framing, cropAt, subs.active, subs.delay, subs.encoding]);
  const desk = useDesk({ doc, kind: "video", el: video, t, frame: frames.now, root: rootRef, fullscreen: fs.active, request });
  const deskMoved = useChanged(desk.open);
  const current = desk.notes.reduce((last, n, i) => (n.time <= snap.time ? i : last), -1);
  const guided = desk.open && desk.tab === "export" && framing === "crop" ? guide : null;

  /* ---------- Idle: hide controls and cursor while watching ---------- */
  const [idle, setIdle] = useState(false);
  const [overControls, setOverControls] = useState(false);
  const idleTimer = useRef(0);
  const poke = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(idleTimer.current), []);

  const error: MediaErrorInfo | null = failure ?? (src.error ? { title: "This video could not be opened.", detail: src.error } : null);
  const loading = !error && (snap.waiting || !snap.ready);
  const pictureless = snap.ready && !snap.width && !error;
  // The size of some films (Ogg) comes a second after the rest.
  const unsure = pictureless && !info;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!unsure) return;
    const timer = setTimeout(() => setWaited(true), 2500);
    return () => { clearTimeout(timer); setWaited(false); };
  }, [unsure]);
  const controlsShown = !idle || snap.paused || !!menu || help || overControls || !!error;

  const openExternal = doc.path && isTauri ? () => { void openWithOS(doc.path!); } : undefined;

  /* ---------- Actions ---------- */
  const toggleCaptions = useCallback(() => {
    const wasOn = !!subs.active;
    if (!subs.toggle()) { t.flash("No subtitles. Load a file from the CC menu.", "closed-captioning"); return; }
    t.flash(wasOn ? "Subtitles off" : "Subtitles on", "closed-captioning");
  }, [subs, t]);

  const nudgeDelay = useCallback((ms: number) => {
    const next = Math.round((subs.delay + ms / 1000) * 10) / 10;
    subs.setDelay(next);
    t.flash(`Subtitle delay ${next > 0 ? "+" : ""}${Math.round(next * 1000)} ms`, "closed-captioning");
  }, [subs, t]);

  const changeSubSize = useCallback((s: SubtitleSize) => {
    setSubSize(s);
    savePrefs({ subtitleSize: s });
  }, []);

  const act = useCallback((a: MediaAction): boolean => {
    let handled = true;
    switch (a.type) {
      case "frame": frames.step(a.dir); break;
      case "fullscreen": void fs.toggle(); break;
      case "escape":
        if (help) setHelp(false);
        else if (menu) setMenu(null);
        else if (fs.active) fs.exit();
        else handled = false;
        break;
      case "pip": if (pip.supported) void pip.toggle(); else handled = false; break;
      case "captions": toggleCaptions(); break;
      case "subDelay": nudgeDelay(a.ms); break;
      case "stats": setStats((v) => !v); break;
      case "help": setHelp((v) => !v); break;
      default: handled = desk.run(a) || t.run(a);
    }
    return handled;
  }, [frames, fs, help, menu, pip, toggleCaptions, nudgeDelay, desk, t]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    poke();
    const a = actionFor(e, "video");
    if (a && (t.hold(() => act(a)) || act(a))) e.preventDefault();
  }, [poke, act, t]);

  const onVideoClick = useCallback(() => {
    if (menu) { setMenu(null); return; }
    t.toggle();
  }, [menu, t]);

  const onHover = useCallback((at: number | null) => {
    if (at != null && Number.isFinite(snap.duration)) thumbs.request(at, snap.duration);
  }, [thumbs, snap.duration]);

  const shape = snap.width / snap.height;
  const preview = useCallback(
    () => (thumbs.available ? <div ref={thumbs.setTarget} className="mp-seek__preview" style={{ ["--mp-shape" as string]: shape }} aria-hidden /> : null),
    [thumbs.available, thumbs.setTarget, shape],
  );

  /* ---------- Derived view state ---------- */
  const shownCues = subs.active ? cuesAt(subs.cues, snap.time - subs.delay) : [];
  const subPx = Math.max(13, Math.min(56, stage.height * SUB_SCALE[subSize]));
  const subRest = stage.height * SUB_REST;
  const timeLabel = remaining && Number.isFinite(snap.duration)
    ? formatRemaining(snap.time, snap.duration)
    : formatTime(snap.time, snap.duration);
  const started = snap.time > 0 || !snap.paused;
  // Going backwards it is paused as far as the element knows.
  const moving = t.shuttle < 0 || !(snap.paused || snap.ended);

  const cls = [
    "mp", "mp--video",
    controlsShown ? "" : "mp--idle",
    fs.active ? "mp--fs" : "",
    fs.pseudo ? "mp--pseudo-fs" : "",
  ].filter(Boolean).join(" ");

  return (
    <div
      ref={rootRef}
      className={cls}
      tabIndex={0}
      aria-label={`Video player: ${doc.name}`}
      onKeyDown={onKeyDown}
      onPointerMove={poke}
      onPointerDown={poke}
    >
      <div className={`mp__body ${desk.open ? "has-desk" : ""}`}>
      <div ref={screenRef} className="mp__screen">
      <div ref={stageRef} className="mp__stage">
        {src.url && (
          <video
            ref={setVideo}
            className="mp__video"
            src={src.url}
            preload={preloadOf(doc.path ?? doc.name)}
            playsInline
            style={{ objectFit: fill ? "cover" : "contain" }}
            onClick={onVideoClick}
            onDoubleClick={() => void fs.toggle()}
            onError={onError}
          />
        )}

        {shownCues.length > 0 && (
          <div
            className="mp-captions"
            style={{ fontSize: `${subPx}px`, bottom: subRest, translate: `0 ${controlsShown ? subRest - SUB_CLEAR : 0}px` }}
            aria-live="off"
          >
            {shownCues.map((c, ci) =>
              c.lines.map((line, li) => (
                <span key={`${ci}:${li}`} className="mp-captions__line">
                  {line.map((sp, si) => (
                    <span key={si} style={{
                      fontStyle: sp.i ? "italic" : undefined,
                      fontWeight: sp.b ? 700 : undefined,
                      textDecoration: sp.u ? "underline" : undefined,
                    }}>{sp.text}</span>
                  ))}
                </span>
              )),
            )}
          </div>
        )}

        {guided && width && height && !error && (
          <CropGuide aspect={guided} at={cropAt} width={width} height={height} stage={stage} fill={fill}
            onAt={setCropAt} onTap={t.toggle} />
        )}

        {pictureless && (!unsure || waited) && (
          <div className="mp-pictureless">
            <Icon name="music-notes" size={30} />
            <p>{info?.video
              ? `The picture is ${info.video.name}, which cannot be shown here. Only the sound plays.`
              : info ? "This file has sound but no picture."
              // What is in it is not known.
              : "No picture of this file can be shown here. Only the sound plays."}</p>
            {(info?.video || !info) && <AskForButton what="an MP4" />}
            {(info?.video || !info) && openExternal && <Button size="sm" icon="arrow-square-out" onClick={openExternal}>Open with the system player</Button>}
          </div>
        )}

        {loading && <div className="mp-spinner" role="status" aria-label="Loading" />}

        {!started && snap.ready && !pictureless && !guided && !error && (
          <button type="button" className="mp-bigplay" onClick={t.toggle} aria-label="Play">
            <Icon name="play" size={34} weight="fill" />
          </button>
        )}

        <BezelView bezel={t.bezel} />

        {stats && (
          <Stats
            video={video}
            name={doc.name}
            via={src.via}
            mime={mediaMime(doc.path ?? doc.name)}
            info={info}
            fps={frames.fps}
            snap={snap}
            onClose={() => setStats(false)}
          />
        )}

        {error && (
          <ErrorPanel {...error} into={error.format ? "an MP4" : undefined} onRetry={src.reload} onOpenExternal={openExternal} />
        )}
      </div>

      <div
        className="mp__controls"
        onMouseDown={keepFocusOnPlayer}
        onPointerEnter={() => setOverControls(true)}
        onPointerLeave={() => setOverControls(false)}
      >
        <Seekbar
          time={snap.time}
          duration={snap.duration}
          buffered={snap.buffered}
          onSeek={t.seek}
          range={t.range}
          marks={desk.marks}
          preview={preview}
          onHover={onHover}
        />
        <div className="mp__bar">
          <button type="button" className="mp-btn mp-btn--play" onClick={t.toggle}
            aria-label={moving ? "Pause" : "Play"} title={moving ? "Pause (Space)" : "Play (Space)"}>
            <StateIcon name={moving ? "pause" : "play"} size={20} weight="fill" />
          </button>
          <button type="button" className="mp-btn mp-btn--skip" onClick={() => t.seekBy(-10)} aria-label="Back 10 seconds" title="Back 10 s">
            <Icon name="clock-counter-clockwise" size={18} />
          </button>
          <button type="button" className="mp-btn mp-btn--skip" onClick={() => t.seekBy(10)} aria-label="Forward 10 seconds" title="Forward 10 s">
            <Icon name="clock-clockwise" size={18} />
          </button>
          <VolumeControl volume={snap.volume} muted={snap.muted} onVolume={t.setVolume} onMute={t.toggleMute} />
          <button type="button" className="mp-time" onClick={() => setRemaining(!remaining)}
            title={remaining ? "Show elapsed time" : "Show remaining time"}>
            <span>{timeLabel}</span>
            <span className="mp-time__total"><span className="mp-time__sep">/</span>{formatTime(snap.duration)}</span>
          </button>

          <span className="mp__spacer" />

          {t.loop && (
            <button type="button" className="mp-chip" onClick={t.toggleLoop} aria-label="Stop looping" title="Looping. Click to stop (R)">
              <Icon name="repeat" size={14} />
            </button>
          )}

          <div className="mp-anchor">
            <button type="button" className={`mp-btn mp-btn--text ${menu === "speed" ? "is-on" : ""}`}
              onClick={() => setMenu(menu === "speed" ? null : "speed")}
              aria-label="Playback speed" aria-haspopup="dialog" aria-expanded={menu === "speed"} title="Speed (< >)">
              {t.shuttle < 0 ? `−${formatRate(-t.shuttle)}` : formatRate(snap.rate)}
            </button>
            {menu === "speed" && (
              <MenuPanel title="Speed" onClose={() => setMenu(null)}>
                <SpeedList rate={snap.rate} onRate={(r) => { t.setRate(r); setMenu(null); }} />
              </MenuPanel>
            )}
          </div>

          <div className="mp-anchor">
            <button type="button" className={`mp-btn ${subs.active ? "is-on" : ""}`}
              onClick={() => setMenu(menu === "subs" ? null : "subs")}
              aria-label="Subtitles" aria-haspopup="dialog" aria-expanded={menu === "subs"} title="Subtitles (V)">
              <StateIcon name="closed-captioning" state={!!subs.active} size={19} weight={subs.active ? "fill" : "regular"} />
            </button>
            {menu === "subs" && (
              <MenuPanel title="Subtitles" onClose={() => setMenu(null)}>
                <div className="mp-menu__list" role="menu">
                  <MenuItem checked={!subs.active} onClick={() => subs.select(null)}>Off</MenuItem>
                  {subs.tracks.map((tr) => (
                    <MenuItem key={tr.path} checked={subs.active === tr.path} onClick={() => subs.select(tr.path)}>
                      {tr.label}
                    </MenuItem>
                  ))}
                  <MenuItem onClick={() => { void subs.addFromDialog(); }}>Load from file…</MenuItem>
                </div>
                {subs.error && <p className="mp-menu__note">{subs.error}</p>}
                <div className="mp-menu__row">
                  <span>Delay</span>
                  <button type="button" className="mp-btn mp-btn--sm" onClick={() => nudgeDelay(-100)} aria-label="Subtitles earlier" title="Earlier (Z)">−</button>
                  <span className="mp-menu__value">{Math.round(subs.delay * 1000)} ms</span>
                  <button type="button" className="mp-btn mp-btn--sm" onClick={() => nudgeDelay(100)} aria-label="Subtitles later" title="Later (Shift+Z)">+</button>
                  {subs.delay !== 0 && (
                    <button type="button" className="mp-btn mp-btn--sm mp-btn--text" onClick={() => subs.setDelay(0)}>Reset</button>
                  )}
                </div>
                <div className="mp-menu__row" role="group" aria-label="Subtitle size">
                  <span>Size</span>
                  {(["s", "m", "l"] as SubtitleSize[]).map((sz) => (
                    <button key={sz} type="button" className={`mp-btn mp-btn--sm mp-btn--text ${subSize === sz ? "is-on" : ""}`}
                      aria-pressed={subSize === sz} onClick={() => changeSubSize(sz)}>
                      {sz.toUpperCase()}
                    </button>
                  ))}
                </div>
              </MenuPanel>
            )}
          </div>

          <div className="mp-anchor">
            <button type="button" className={`mp-btn ${menu === "settings" ? "is-on" : ""}`}
              onClick={() => setMenu(menu === "settings" ? null : "settings")}
              aria-label="Settings" aria-haspopup="dialog" aria-expanded={menu === "settings"} title="Settings">
              <Icon name="gear-six" size={19} />
            </button>
            {menu === "settings" && (
              <MenuPanel title="Settings" onClose={() => setMenu(null)}>
                <div className="mp-menu__list" role="menu">
                  <MenuItem checked={t.loop} onClick={t.toggleLoop} hint="R">Loop</MenuItem>
                  <MenuItem checked={fill} onClick={() => setFill(!fill)}>Fill the frame</MenuItem>
                  <MenuItem checked={stats} onClick={() => setStats((v) => !v)} hint="T">Stats</MenuItem>
                  {pip.supported && (
                    <MenuItem checked={pip.active} onClick={() => { setMenu(null); void pip.toggle(); }} hint="P">Picture in picture</MenuItem>
                  )}
                  <MenuItem onClick={() => { setMenu(null); setHelp(true); }} hint="?">Keyboard shortcuts</MenuItem>
                  {openExternal && <MenuItem onClick={() => { setMenu(null); openExternal(); }}>Open with the system player</MenuItem>}
                </div>
              </MenuPanel>
            )}
          </div>

          {!desk.look && (
            <button type="button" className={`mp-btn ${desk.open ? "is-on" : ""}`} onClick={() => desk.setOpen(!desk.open)}
              aria-label="Notes and export" aria-expanded={desk.open} title="Notes and export (D)">
              <Icon name="checklist" size={19} />
            </button>
          )}
          {pip.supported && (
            <button type="button" className={`mp-btn mp-btn--pip ${pip.active ? "is-on" : ""}`} onClick={() => void pip.toggle()}
              aria-label="Picture in picture" title="Picture in picture (P)">
              <Icon name="picture-in-picture" size={19} />
            </button>
          )}
          <button type="button" className="mp-btn" onClick={() => void fs.toggle()}
            aria-label={fs.active ? "Exit fullscreen" : "Fullscreen"} title={fs.active ? "Exit fullscreen (F)" : "Fullscreen (F)"}>
            <StateIcon name={fs.active ? "corners-in" : "corners-out"} size={19} />
          </button>
        </div>
      </div>
      </div>
      {desk.open && (
        <Desk desk={desk} t={t} el={video} kind="video" duration={snap.duration} current={current} request={request} crop={crop} arrives={deskMoved} />
      )}
      </div>

      {help && <ShortcutSheet kind="video" onClose={() => setHelp(false)} />}
    </div>
  );
}

/* ---------- Stats overlay ---------- */

function Stats({ video, name, via, mime, info, fps, snap, onClose }: {
  video: HTMLVideoElement | null;
  name: string;
  via: string | null;
  mime: string;
  info: MediaInfo | null;
  fps: number | null;
  snap: ReturnType<typeof useMediaElement>;
  onClose: () => void;
}) {
  const q = video?.getVideoPlaybackQuality?.();
  const ahead = snap.buffered.find(([s, e]) => snap.time >= s && snap.time <= e);
  const rows: Array<[string, string]> = [
    ["File", `${name} (${(extname(name) || "?").toUpperCase()}, ${mime})`],
    ["Source", via === "stream" ? "Streamed from disk" : via === "blob" ? "Loaded into memory" : "—"],
    ["Resolution", snap.width ? `${snap.width} × ${snap.height}` : "—"],
    ["Viewport", video ? `${video.clientWidth} × ${video.clientHeight}` : "—"],
    ["Codecs", info ? [info.video?.name, info.audio?.name ?? "no sound"].filter(Boolean).join(", ") : "—"],
    ["Frame rate", fps ? `${Number(fps.toFixed(2))} fps${info?.video?.fps ? "" : " (measured)"}` : "measured while it plays"],
    ["Frames", q ? `${q.droppedVideoFrames} dropped of ${q.totalVideoFrames}` : "—"],
    ["Buffered ahead", ahead ? `${(ahead[1] - snap.time).toFixed(1)} s` : "0 s"],
    ["Position", `${snap.time.toFixed(3)} / ${Number.isFinite(snap.duration) ? snap.duration.toFixed(3) : "?"} s`],
    ["Speed · volume", `${formatRate(snap.rate)} · ${snap.muted ? "muted" : `${Math.round(snap.volume * 100)}%`}`],
  ];
  return (
    <div className="mp-stats" role="status">
      <button type="button" className="mp-btn mp-btn--sm mp-stats__close" onClick={onClose} aria-label="Close stats">
        <Icon name="x" size={14} />
      </button>
      <dl>
        {rows.map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}
      </dl>
    </div>
  );
}
