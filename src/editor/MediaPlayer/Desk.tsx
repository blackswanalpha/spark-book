/* ============================================================
   sparkBook · src/editor/MediaPlayer/Desk.tsx
   The panel beside the player. The range is always in view, below it
   either the notes or the exports.

   Nothing here follows the clock through props, so it does not render
   again for every frame that plays.
   ============================================================ */
import { memo, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@ui/Icon";
import { Button } from "@ui/Button";
import { basename } from "@store/documents";
import { writeClipboardText } from "@bridge/clipboard";
import { openPath } from "@shell/openDocument";
import {
  ASPECTS, cropBox, formatTimecode, parseTimecode, planExport, rangeProblem,
  type AspectId, type ExportKind, type Framing,
} from "@/content/clips";
import type { ExportRequest } from "./exports";
import type { MediaKind } from "./keymap";
import { StateIcon, useChanged } from "./parts";
import type { Note } from "./notes";
import type { Desk as DeskApi } from "./useDesk";
import type { Transport } from "./useTransport";

export interface CropSettings {
  framing: Framing;
  setFraming: (f: Framing) => void;
  at: number;
  setAt: (at: number) => void;
  guide: AspectId | null;
  setGuide: (a: AspectId | null) => void;
}

interface DeskProps {
  desk: DeskApi;
  t: Transport;
  el: HTMLMediaElement | null;
  kind: MediaKind;
  duration: number;
  /** Row of the note that is playing or was last passed. */
  current: number;
  request: ExportRequest;
  crop?: CropSettings;
  /** It was opened just now, not with the file. */
  arrives: boolean;
}

export const Desk = memo(function Desk(props: DeskProps) {
  const { desk, t, el, duration } = props;
  const uid = useId();
  const turned = useChanged(desk.tab);
  const tabs = [
    { id: "notes" as const, label: "Notes", count: desk.notes.length },
    { id: "export" as const, label: "Export", count: 0 },
  ];
  return (
    <aside className={`mp-desk ${props.arrives ? "is-arriving" : ""}`} aria-label="Notes and export">
      <div className="mp-desk__head">
        <button type="button" className="mp-desk__now" onClick={desk.copyTime} title="Copy timecode (C)" aria-label="Copy timecode">
          <Now el={el} now={desk.now} />
          <Icon name="copy" size={14} />
        </button>
        <span className="mp__spacer" />
        <button type="button" className="mp-desk__icon" onClick={() => desk.setOpen(false)} aria-label="Close the panel" title="Close (D)">
          <Icon name="x" size={15} />
        </button>
      </div>
      <RangeRow t={t} duration={duration} problemId={`${uid}-range`} />
      <div className="mp-desk__tabs" role="tablist" aria-label="Panel">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" role="tab" id={`${uid}-${tab.id}`} aria-controls={`${uid}-panel`}
            aria-selected={desk.tab === tab.id} tabIndex={desk.tab === tab.id ? 0 : -1}
            onClick={() => desk.setTab(tab.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const other = tab.id === "notes" ? "export" : "notes";
              desk.setTab(other);
              document.getElementById(`${uid}-${other}`)?.focus();
            }}>
            {tab.label}{tab.count > 0 && <span className="mp-desk__count">{tab.count}</span>}
          </button>
        ))}
      </div>
      <div key={desk.tab} className={`mp-desk__panel ${turned ? "is-turned" : ""}`} role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-${desk.tab}`}>
        {desk.tab === "notes" ? <Notes {...props} /> : <Exports {...props} problemId={`${uid}-range`} />}
      </div>
    </aside>
  );
});

/* ---------- The clock ---------- */

/** After a seek the frame comes up a moment later. */
const SETTLE_MS = 400;

function Now({ el, now }: { el: HTMLMediaElement | null; now: () => number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    let until = 0;
    const tick = () => {
      const text = formatTimecode(now());
      if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
      frame = (el && !el.paused) || performance.now() < until ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      until = performance.now() + SETTLE_MS;
      if (!frame) tick();
    };
    wake();
    const events = ["play", "pause", "seeking", "seeked", "timeupdate", "loadedmetadata", "emptied"];
    for (const e of events) el?.addEventListener(e, wake);
    return () => {
      cancelAnimationFrame(frame);
      for (const e of events) el?.removeEventListener(e, wake);
    };
  }, [el, now]);
  return <span ref={ref} className="mp-desk__code">00:00.000</span>;
}

/* ---------- In and Out ---------- */

function RangeRow({ t, duration, problemId }: { t: Transport; duration: number; problemId: string }) {
  const { range } = t;
  const problem = rangeProblem(range, Number.isFinite(duration) ? duration : null);
  const set = range.in != null || range.out != null;
  const end = range.out ?? (Number.isFinite(duration) ? duration : null);
  const length = set && end != null ? Math.max(0, end - (range.in ?? 0)) : null;
  const field = (edge: "in" | "out") => (
    <TimeField label={edge === "in" ? "In" : "Out"} shortcut={edge === "in" ? "I" : "O"} value={range[edge]} max={duration}
      onNow={() => t.run({ type: "mark", edge })}
      onValue={(v) => t.setMark(edge, v)}
      placeholder={edge === "in" ? formatTimecode(0) : Number.isFinite(duration) ? formatTimecode(duration) : "end"}
      key={edge} />
  );
  return (
    <div className="mp-desk__range">
      {field("in")}
      {field("out")}
      {problem
        ? <span className="mp-desk__length is-bad" id={problemId}>{problem}</span>
        : <span className="mp-desk__length" title="Length of the range">{length == null ? "Whole file" : `${formatTimecode(length)} long`}</span>}
      <button type="button" className="mp-desk__icon" onClick={t.toggleLoop} aria-pressed={t.loop}
        aria-label={set ? "Loop the range" : "Loop the whole file"} title={set ? "Loop the range (R)" : "Loop the whole file (R)"}>
        <StateIcon name="repeat" state={t.loop} size={15} />
      </button>
      <button type="button" className="mp-desk__icon" onClick={() => t.run({ type: "clearRange" })} disabled={!set}
        aria-label="Clear In and Out" title="Clear In and Out (X)">
        <Icon name="eraser" size={15} />
      </button>
    </div>
  );
}

function TimeField({ label, shortcut, value, max, placeholder, onNow, onValue }: {
  label: string; shortcut: string; value: number | null; max: number; placeholder: string;
  onNow: () => void; onValue: (t: number | null) => void;
}) {
  const written = value == null ? "" : formatTimecode(value);
  const moved = useChanged(written);
  const [text, setText] = useState(written);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(written); setBad(false); }, [written]);
  /** True when the field holds a time, or nothing. */
  const commit = () => {
    if (text.trim() === written) return true;
    if (!text.trim()) { onValue(null); return true; }
    const t = parseTimecode(text);
    if (t == null) return false;
    const within = Number.isFinite(max) ? Math.min(t, max) : t;
    onValue(within);
    setText(formatTimecode(within));
    return true;
  };
  return (
    <span className="mp-desk__field">
      <button type="button" onClick={onNow} title={`Set ${label} here (${shortcut})`} aria-label={`Set ${label} here`}>
        <span key={written} className={moved ? "mp-ticked" : undefined}>{label}</span>
      </button>
      <input value={text} placeholder={placeholder} aria-label={`${label}, as a timecode`} aria-invalid={bad || undefined}
        spellCheck={false} autoComplete="off" inputMode="decimal"
        onChange={(e) => { setText(e.currentTarget.value); setBad(false); }}
        onMouseDown={(e) => {
          // Left to itself, the click would put the caret in what focus selected.
          if (document.activeElement === e.currentTarget) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => { if (!commit()) { setText(written); setBad(false); } }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (commit()) e.currentTarget.closest<HTMLElement>(".mp")?.focus({ preventScroll: true }); else setBad(true); }
          if (e.key === "Escape") { e.stopPropagation(); setText(written); setBad(false); }
        }} />
    </span>
  );
}

/* ---------- Notes ---------- */

function Notes({ desk, current }: DeskProps) {
  const { notes, state, typing, file } = desk;
  const list = useRef<HTMLUListElement>(null);
  const draft = typing && !typing.note ? typing : null;
  const at = draft ? notes.filter((n) => n.time <= draft.time).length : -1;

  // Keep the note that is playing in view, but leave the list alone while
  // someone is in it.
  useEffect(() => {
    const row = list.current?.children[current] as HTMLElement | undefined;
    if (row && !list.current?.contains(document.activeElement)) row.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  if (!file) return <p className="mp-desk__empty">Save the file first. Notes are kept in a Markdown file beside it.</p>;
  if (state.error) return <p className="mp-desk__empty" role="alert">{state.error} Nothing is written to it until it can be read.</p>;

  const rows = notes.map((n, i) => (
    typing?.note && typing.note.line === n.line
      ? <NoteInput key="typing" desk={desk} time={n.time} initial={n.text} />
      // A note keeps its row, and the row its focus, while its text, its box
      // and the lines above it change.
      : <NoteRow key={`${n.time}:${i - notes.findIndex((o) => o.time === n.time)}`} desk={desk} note={n} current={i === current} />
  ));
  if (draft) rows.splice(at, 0, <NoteInput key="typing" desk={desk} time={draft.time} initial="" isNew />);

  return (
    <>
      <div className="mp-desk__bar">
        <Button size="sm" icon="plus" onClick={() => desk.write(null)} disabled={!state.notes} title="Add a note here (N)">Add note</Button>
        <span className="mp__spacer" />
        {notes.length > 0 && <Button size="sm" variant="ghost" icon="copy" onClick={desk.copyNotes}>Copy all</Button>}
        {notes.length > 0 && (
          <button type="button" className="mp-desk__icon" onClick={() => void openPath(file)}
            aria-label={`Open ${basename(file)}`} title={`Open ${basename(file)}`}>
            <Icon name="file" size={15} />
          </button>
        )}
      </div>
      {rows.length > 0 ? (
        <ul ref={list} className="mp-notes" onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const all = [...(list.current?.querySelectorAll<HTMLElement>(".mp-note__go") ?? [])];
          const from = all.indexOf(e.target as HTMLElement);
          const to = all[from + (e.key === "ArrowDown" ? 1 : -1)];
          if (from < 0) return;
          e.preventDefault();
          to?.focus();
        }}>{rows}</ul>
      ) : state.notes && (
        <p className="mp-desk__empty">
          Press <kbd>N</kbd> while it plays to write a note at that moment. Enter saves it and carries on.
        </p>
      )}
    </>
  );
}

function NoteRow({ desk, note, current }: { desk: DeskApi; note: Note; current: boolean }) {
  const label = note.text || "Note with no text";
  const ticked = useChanged(note.done);
  return (
    <li className={`mp-note ${note.done ? "is-done" : ""} ${ticked && note.done ? "is-ticked" : ""} ${current ? "is-current" : ""} ${desk.fresh === note.time ? "is-fresh" : ""}`}>
      <input type="checkbox" checked={note.done} aria-label={`Done: ${label}`}
        onChange={(e) => desk.check(note, e.currentTarget.checked)} />
      <button type="button" className="mp-note__go" aria-current={current || undefined}
        onClick={() => desk.jump(note)} onDoubleClick={() => desk.write(note)}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); desk.remove(note); }
          if (e.key === "F2") { e.preventDefault(); desk.write(note); }
        }}>
        <span className="mp-note__time">{formatTimecode(note.time)}</span>
        <span className="mp-note__text">{note.text}</span>
      </button>
      <span className="mp-note__tools">
        <button type="button" className="mp-desk__icon" onClick={() => desk.write(note)} aria-label={`Edit: ${label}`} title="Edit (F2)">
          <Icon name="pencil" size={14} />
        </button>
        <button type="button" className="mp-desk__icon" onClick={() => desk.remove(note)} aria-label={`Delete: ${label}`} title="Delete (Del)">
          <Icon name="trash" size={14} />
        </button>
      </span>
    </li>
  );
}

function NoteInput({ desk, time, initial, isNew }: { desk: DeskApi; time: number; initial: string; isNew?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <li className={`mp-note is-typing ${isNew ? "is-new" : ""}`}>
      <span className="mp-note__time">{formatTimecode(time)}</span>
      <input ref={ref} className="mp-note__input" defaultValue={initial} placeholder="What needs to change here?"
        aria-label={`Note at ${formatTimecode(time)}`}
        onChange={(e) => desk.typed(e.currentTarget.value)}
        onBlur={() => desk.finish(true, false)}
        onKeyDown={(e) => {
          // Enter also ends a word in Japanese, Chinese and Korean input.
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") { e.preventDefault(); desk.finish(true, true); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); desk.finish(false, true); }
        }} />
    </li>
  );
}

/* ---------- Exports ---------- */

const SHAPES: AspectId[] = ["9x16", "1x1", "4x5"];

function Exports({ desk, kind, request, crop, problemId }: DeskProps & { problemId: string }) {
  if (!desk.file) return <p className="mp-desk__empty">Save the file first. Exports are written beside it.</p>;
  // Said once, beside the range. The rows it stops keep telling what they do.
  const problem = rangeProblem(request.range, request.duration);
  const range = problem ? { in: 0, out: 1 } : request.range;
  const row = (what: ExportKind, icon: ReactNode, label: string, how?: string) => {
    const plan = planExport(what, { ...request, range, taken: [] });
    const stopped = !!problem && what !== "frame";
    const off = "unavailable" in plan ? plan.unavailable : null;
    return (
      <button type="button" className="mp-export" aria-disabled={off || stopped ? true : undefined}
        aria-describedby={stopped ? problemId : undefined}
        onClick={() => { if (!off && !stopped) desk.export(what); }}>
        <span className="mp-export__icon">{typeof icon === "string" ? <Icon name={icon} size={16} /> : icon}</span>
        <span className="mp-export__name">{label}</span>
        <span className="mp-export__how">{off ?? how ?? ("how" in plan ? plan.how : "")}</span>
      </button>
    );
  };
  const { result } = desk;
  return (
    <div className="mp-exports">
      {result?.state === "shown" && <Command command={result.command} onClose={desk.dismiss} />}
      {row("cut", "scissors", "Cut")}
      {kind === "audio" && row("mp3", "music-notes", "MP3")}
      {kind === "video" && row("frame", "camera", "Save this frame", "PNG at full size, into frames/")}
      {crop && (
        <section className="mp-exports__shapes" aria-label="Other shapes">
          <div className="mp-exports__framing" data-at={crop.framing} role="radiogroup" aria-label="How the picture is fitted">
            {([["crop", "Crop"], ["fit", "Blurred bars"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={crop.framing === id} tabIndex={crop.framing === id ? 0 : -1}
                onClick={() => crop.setFraming(id)}
                onKeyDown={(e) => {
                  if (!e.key.startsWith("Arrow")) return;
                  e.preventDefault();
                  crop.setFraming(id === "crop" ? "fit" : "crop");
                  const other = e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling;
                  (other as HTMLElement | null)?.focus();
                }}>{label}</button>
            ))}
          </div>
          {SHAPES.map((id) => {
            const cuts = crop.framing === "crop" && !!request.width && !!request.height && !!cropBox(request.width, request.height, id).axis;
            return (
              <div key={id} className="mp-exports__shape">
                {row(id, <span className="mp-shape" data-shape={id} />, `${ASPECTS[id].name} ${ASPECTS[id].label}`)}
                {cuts && (
                  <button type="button" className="mp-desk__icon" aria-pressed={crop.guide === id}
                    onClick={() => crop.setGuide(crop.guide === id ? null : id)}
                    aria-label={`Place the ${ASPECTS[id].label} crop`} title="Show the crop on the picture and drag it">
                    <Icon name="tool-crop" size={15} />
                  </button>
                )}
              </div>
            );
          })}
          {crop.guide && crop.framing === "crop" && (
            <label className="mp-exports__place">
              <span>Crop position</span>
              <input type="range" min={0} max={100} step={1} value={Math.round(crop.at * 100)}
                aria-valuetext={`${Math.round(crop.at * 100)}%`}
                onChange={(e) => crop.setAt(Number(e.currentTarget.value) / 100)} />
              <output>{Math.round(crop.at * 100)}%</output>
            </label>
          )}
        </section>
      )}
      {kind === "video" && (
        <>
          {row("social", "send", "Compress for social")}
          {row("gif", "gif", "GIF")}
          {row("audio", "music-notes", "Sound only")}
          {row("captions", "closed-captioning", "Burn in subtitles")}
        </>
      )}
    </div>
  );
}

function Command({ command, onClose }: { command: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { setCopied(false); }, [command]);
  return (
    <div className="mp-command" role="status">
      <p>There is no terminal in the browser. Run this in the folder the file is in:</p>
      <pre tabIndex={0}>{command}</pre>
      <div className="mp-command__actions">
        <Button size="sm" variant="primary" icon={copied ? "check" : "copy"} className={copied ? "is-copied" : undefined}
          onClick={() => { void writeClipboardText(command).then(setCopied); }}>{copied ? "Copied" : "Copy command"}</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}
