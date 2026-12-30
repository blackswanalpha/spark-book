/* ============================================================
   sparkBook · src/editor/MediaPlayer/AudioPlayer.tsx
   The audio surface: cover art and tags, a waveform to seek on,
   and the shared transport.

   Playback streams like video. The waveform and tags need the
   bytes, so they are read separately and only for files small
   enough to decode in memory; larger files get a plain scrubber.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OpenDoc } from "@store/documents";
import { Icon } from "@ui/Icon";
import { extname, isTauri, openWithOS, readFileBase64, stat } from "@bridge/commands";
import { base64ToBytes, base64ByteLength, formatBytes } from "@lib/binary";
import { stemOf } from "@/content/clips";
import { BLOB_LIMIT, preloadOf, useMediaSource, useMediaFailure, type MediaErrorInfo } from "./source";
import type { MediaAction } from "./keymap";
import { useMediaElement } from "./useMediaElement";
import { useTransport } from "./useTransport";
import { useViewState } from "./session";
import type { ExportRequest } from "./exports";
import { useDesk } from "./useDesk";
import { Desk } from "./Desk";
import { formatRate, formatRemaining, formatTime } from "./time";
import { readTags, type AudioTags } from "./tags";
import { decodePeaks } from "./peaks";
import { Waveform } from "./Waveform";
import {
  Seekbar, VolumeControl, MenuPanel, SpeedList, BezelView, ErrorPanel, ShortcutSheet,
  StateIcon, useChanged,
  actionFor, keepFocusOnPlayer, useKeepFocus, usePlayerWidths, useTabbedRing,
} from "./parts";

/** Largest file read for waveform and tags. */
export const ANALYSE_LIMIT = 64 * 1024 * 1024;

type Analysis =
  | { state: "idle" | "reading" | "decoding" }
  | { state: "done"; peaks: Float32Array; channels: number }
  | { state: "skipped"; reason: string };

export function AudioPlayer({ doc }: { doc: OpenDoc }) {
  const src = useMediaSource(doc);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const snap = useMediaElement(audio);

  /* ---------- Bytes → tags, cover, waveform ---------- */
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [size, setSize] = useState<number | null>(null);
  const [tags, setTags] = useState<AudioTags | null>(null);
  const [analysis, setAnalysis] = useState<Analysis>({ state: "idle" });

  useEffect(() => {
    setBytes(null);
    setTags(null);
    setSize(null);
    setAnalysis({ state: "reading" });
    let cancelled = false;
    (async () => {
      let b64 = doc.raw;
      if (!b64) {
        if (!doc.path) return;
        const info = await stat(doc.path).catch(() => null);
        if (info?.size) setSize(info.size);
        if (info && info.size > ANALYSE_LIMIT) {
          setAnalysis({ state: "skipped", reason: `No waveform for files over ${formatBytes(ANALYSE_LIMIT)}.` });
          return;
        }
        b64 = await readFileBase64(doc.path);
      }
      if (cancelled) return;
      const data = base64ToBytes(b64);
      setSize(base64ByteLength(b64));
      setTags(readTags(data));
      setBytes(data);
    })().catch(() => {
      if (!cancelled) setAnalysis({ state: "skipped", reason: "The file could not be read for a waveform." });
    });
    return () => { cancelled = true; };
    // A new version is the same path with other bytes.
  }, [doc.path, doc.raw, src.version]);

  // Decode once the duration is known: it bounds the decode buffer.
  const durationKnown = Number.isFinite(snap.duration) && snap.duration > 0;
  useEffect(() => {
    if (!bytes || !snap.ready) return;
    let cancelled = false;
    setAnalysis({ state: "decoding" });
    decodePeaks(bytes, snap.duration)
      .then((d) => { if (!cancelled) setAnalysis({ state: "done", peaks: d.peaks, channels: d.channels }); })
      .catch(() => { if (!cancelled) setAnalysis({ state: "skipped", reason: "This format could not be decoded for a waveform." }); })
      // The compressed bytes are not needed after decoding.
      .finally(() => { if (!cancelled) setBytes(null); });
    return () => { cancelled = true; };
    // snap.duration is read once per byte buffer on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, snap.ready]);

  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    const pic = tags?.picture;
    if (!pic) return;
    const url = URL.createObjectURL(new Blob([pic.data.slice() as unknown as BlobPart], { type: pic.mime }));
    setCover(url);
    return () => { URL.revokeObjectURL(url); setCover(null); };
  }, [tags]);

  const title = tags?.title || stemOf(doc.name);
  const meta = useMemo(
    () => ({ title, artist: tags?.artist, album: tags?.album, artwork: cover ?? undefined }),
    [title, tags?.artist, tags?.album, cover],
  );
  const t = useTransport(audio, snap, doc, meta, { onceOnly: src.served && src.size > BLOB_LIMIT });

  /* ---------- UI state ---------- */
  const rootRef = useRef<HTMLDivElement>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [remaining, setRemaining] = useViewState(doc.id, "remaining", false);
  const { failure, onError } = useMediaFailure(audio, src, doc);
  useKeepFocus(rootRef);
  useTabbedRing(rootRef);
  const screenRef = usePlayerWidths(rootRef);

  const duration = durationKnown ? snap.duration : null;
  const request = useMemo<ExportRequest>(() => ({
    media: "audio", name: doc.name, duration, width: null, height: null, codecs: null,
    range: t.range, frame: 0, framing: "crop", cropAt: 0.5, subtitles: null,
  }), [doc.name, duration, t.range]);
  const position = useCallback(() => audio?.currentTime ?? 0, [audio]);
  const desk = useDesk({ doc, kind: "audio", el: audio, t, frame: position, root: rootRef, fullscreen: false, request });
  const deskMoved = useChanged(desk.open);
  const current = desk.notes.reduce((last, n, i) => (n.time <= snap.time ? i : last), -1);

  const openExternal = doc.path && isTauri ? () => { void openWithOS(doc.path!); } : undefined;

  const act = useCallback((a: MediaAction): boolean => {
    let handled = true;
    if (a.type === "help") setHelp((v) => !v);
    else if (a.type === "escape") {
      if (help) setHelp(false);
      else if (speedOpen) setSpeedOpen(false);
      else handled = false;
    } else handled = desk.run(a) || t.run(a);
    return handled;
  }, [help, speedOpen, desk, t]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const a = actionFor(e, "audio");
    if (a && (t.hold(() => act(a)) || act(a))) e.preventDefault();
  }, [act, t]);

  const error: MediaErrorInfo | null = failure ?? (src.error ? { title: "This audio could not be opened.", detail: src.error } : null);
  const subtitle = [tags?.artist, tags?.album, tags?.year].filter(Boolean).join(" · ");
  const facts = [
    (extname(doc.name) || "audio").toUpperCase(),
    size != null ? formatBytes(size) : null,
    analysis.state === "done" ? (analysis.channels === 1 ? "mono" : analysis.channels === 2 ? "stereo" : `${analysis.channels} ch`) : null,
  ].filter(Boolean).join(" · ");
  // Going backwards it is paused as far as the element knows.
  const moving = t.shuttle < 0 || !(snap.paused || snap.ended);
  const timeLabel = remaining && durationKnown
    ? formatRemaining(snap.time, snap.duration)
    : formatTime(snap.time, snap.duration);

  return (
    <div
      ref={rootRef}
      className="mp mp--audio"
      tabIndex={0}
      aria-label={`Audio player: ${doc.name}`}
      onKeyDown={onKeyDown}
    >
      {src.url && (
        <audio ref={setAudio} src={src.url} preload={preloadOf(doc.path ?? doc.name)} onError={onError} />
      )}

      <div className={`mp__body ${desk.open ? "has-desk" : ""}`}>
      <div ref={screenRef} className="mp__screen">
      <div className="mp-audio">
        <div className="mp-audio__head">
          <div className="mp-audio__art">
            {cover ? <img src={cover} alt={`Cover of ${title}`} /> : <Icon name="music-notes" size={48} />}
          </div>
          <div className="mp-audio__meta">
            <h2 className="mp-audio__title" title={title}>{title}</h2>
            {subtitle && <p className="mp-audio__sub">{subtitle}</p>}
            <p className="mp-audio__facts">{facts}</p>
          </div>
        </div>

        <div className="mp-audio__scrub" onMouseDown={keepFocusOnPlayer}>
          {analysis.state === "done" ? (
            <Waveform peaks={analysis.peaks} time={snap.time} duration={snap.duration} range={t.range} marks={desk.marks} onSeek={t.seek} />
          ) : (
            <div className="mp-audio__plain">
              <Seekbar time={snap.time} duration={snap.duration} buffered={snap.buffered} onSeek={t.seek} range={t.range} marks={desk.marks} />
              {!error && (
                <p className="mp-audio__note">
                  {analysis.state === "skipped" ? analysis.reason : "Drawing waveform…"}
                </p>
              )}
            </div>
          )}
          <div className="mp-audio__times">
            <button type="button" className="mp-time" onClick={() => setRemaining(!remaining)}
              title={remaining ? "Show elapsed time" : "Show remaining time"}>
              {timeLabel}
            </button>
            <span className="mp-time mp-time--static">{formatTime(snap.duration)}</span>
          </div>
        </div>

        <div className="mp-audio__transport" onMouseDown={keepFocusOnPlayer}>
          <button type="button" className="mp-btn" onClick={() => t.seekBy(-10)} aria-label="Back 10 seconds" title="Back 10 s">
            <Icon name="clock-counter-clockwise" size={20} />
          </button>
          <button type="button" className="mp-btn mp-btn--hero" onClick={t.toggle}
            aria-label={moving ? "Pause" : "Play"} title={moving ? "Pause (Space)" : "Play (Space)"}>
            <StateIcon name={moving ? "pause" : "play"} size={26} weight="fill" />
          </button>
          <button type="button" className="mp-btn" onClick={() => t.seekBy(10)} aria-label="Forward 10 seconds" title="Forward 10 s">
            <Icon name="clock-clockwise" size={20} />
          </button>
        </div>

        <div className="mp-audio__aux" onMouseDown={keepFocusOnPlayer}>
          <VolumeControl volume={snap.volume} muted={snap.muted} onVolume={t.setVolume} onMute={t.toggleMute} />
          <span className="mp__spacer" />
          <button type="button" className={`mp-btn ${t.loop ? "is-on" : ""}`} onClick={t.toggleLoop}
            aria-label="Loop" aria-pressed={t.loop} title="Loop (R)">
            <StateIcon name="repeat" state={t.loop} size={19} />
          </button>
          <div className="mp-anchor">
            <button type="button" className={`mp-btn mp-btn--text ${speedOpen ? "is-on" : ""}`}
              onClick={() => setSpeedOpen((v) => !v)} aria-label="Playback speed"
              aria-haspopup="dialog" aria-expanded={speedOpen} title="Speed (< >)">
              {t.shuttle < 0 ? `−${formatRate(-t.shuttle)}` : formatRate(snap.rate)}
            </button>
            {speedOpen && (
              <MenuPanel title="Speed" onClose={() => setSpeedOpen(false)}>
                <SpeedList rate={snap.rate} onRate={(r) => { t.setRate(r); setSpeedOpen(false); }} />
              </MenuPanel>
            )}
          </div>
          {!desk.look && (
            <button type="button" className={`mp-btn ${desk.open ? "is-on" : ""}`} onClick={() => desk.setOpen(!desk.open)}
              aria-label="Notes and export" aria-expanded={desk.open} title="Notes and export (D)">
              <Icon name="checklist" size={19} />
            </button>
          )}
          <button type="button" className="mp-btn" onClick={() => setHelp(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
            <Icon name="keyboard" size={19} />
          </button>
        </div>
      </div>

      {snap.waiting && !error && <div className="mp-spinner mp-spinner--corner" role="status" aria-label="Loading" />}
      <BezelView bezel={t.bezel} />
      {error && (
        <ErrorPanel {...error} into={error.format ? "an MP3" : undefined} onRetry={src.reload} onOpenExternal={openExternal} />
      )}
      </div>
      {desk.open && (
        <Desk desk={desk} t={t} el={audio} kind="audio" duration={snap.duration} current={current} request={request} arrives={deskMoved} />
      )}
      </div>
      {help && <ShortcutSheet kind="audio" onClose={() => setHelp(false)} />}
    </div>
  );
}
