/* ============================================================
   sparkBook · src/editor/MediaPlayer/parts.tsx
   Pieces both players share: scrubber, volume, speed list,
   feedback bezel, error panel, shortcut sheet, and a menu panel
   that renders inside the player so it survives fullscreen.
   ============================================================ */
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@ui/Icon";
import { Button } from "@ui/Button";
import { useWidthSteps } from "@ui/useWidthSteps";
import { AskForButton } from "../shared/AskFor";
import { AskFor } from "../shared/onlyLook";
import { formatRate, formatTime, RATES } from "./time";
import { keyToAction, repeats, SHORTCUTS, type MediaAction, type MediaKind } from "./keymap";
import type { MediaRange } from "./session";
import type { Bezel } from "./useTransport";

/* ---------- Movement ---------- */

/** True once `value` has been another than it was at first. What a person
    changed moves. What was there when the player opened stands still. */
export function useChanged(value: unknown): boolean {
  const first = useRef(value);
  const changed = useRef(false);
  if (first.current !== value) changed.current = true;
  return changed.current;
}

/** An icon that says how things stand, and ticks when that changes. `state`
    is for one that stays the same picture. */
export function StateIcon({ state, name, ...rest }: { state?: unknown; name: string; size: number; weight?: "fill" | "regular" }) {
  const now = state ?? name;
  const changed = useChanged(now);
  return <Icon key={String(now)} name={name} className={changed ? "mp-ticked" : undefined} {...rest} />;
}

/* ---------- Pointer → time helper ---------- */

/** Time under `clientX` within `el`, for a timeline spanning `duration`. */
export function timeAt(el: HTMLElement, clientX: number, duration: number): number {
  const r = el.getBoundingClientRect();
  const f = r.width > 0 ? (clientX - r.left) / r.width : 0;
  return Math.max(0, Math.min(1, f)) * (Number.isFinite(duration) ? duration : 0);
}

/** A note's place on a timeline. `fresh`: it was written just now. */
export interface Mark { time: number; text: string; done: boolean; fresh?: boolean }
const NO_MARKS: readonly Mark[] = [];

/** How close, in pixels, the pointer has to be to a mark to mean it. */
const MARK_REACH = 5;

/** The mark under the pointer at time `t`, if there is one. */
function markNear(el: HTMLElement, t: number, duration: number, marks: readonly Mark[]): Mark | null {
  const reach = (MARK_REACH / Math.max(1, el.getBoundingClientRect().width)) * duration;
  let best: Mark | null = null;
  for (const m of marks) {
    if (Math.abs(m.time - t) <= reach && (!best || Math.abs(m.time - t) < Math.abs(best.time - t))) best = m;
  }
  return best;
}

/**
 * Drag-to-seek over any horizontal timeline. Seeks are coalesced to one
 * per animation frame: a drag across a two-hour file would otherwise
 * queue hundreds of seeks the decoder has to abandon.
 */
export function useScrub(duration: number, onSeek: (t: number) => void, marks: readonly Mark[] = NO_MARKS) {
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [mark, setMark] = useState<Mark | null>(null);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);

  const flush = useCallback(() => {
    frame.current = 0;
    if (pending.current != null) onSeek(pending.current);
    pending.current = null;
  }, [onSeek]);

  const queue = useCallback((t: number) => {
    pending.current = t;
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  }, [flush]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !Number.isFinite(duration)) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const at = timeAt(e.currentTarget, e.clientX, duration);
      const t = markNear(e.currentTarget, at, duration, marks)?.time ?? at;
      setDrag(t);
      queue(t);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const t = timeAt(e.currentTarget, e.clientX, duration);
      setHover(t);
      setMark(markNear(e.currentTarget, t, duration, marks));
      if (drag != null) { setDrag(t); queue(t); }
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      if (drag == null) return;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      pending.current = null;
      const at = timeAt(e.currentTarget, e.clientX, duration);
      onSeek(markNear(e.currentTarget, at, duration, marks)?.time ?? at);
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
    onPointerLeave: () => setHover(null),
  };
  return { drag, hover, mark: hover == null ? null : mark, handlers };
}

/* ---------- What is drawn on a timeline: the range and the notes ---------- */

export function TimelineMarks({ range, marks, duration }: { range: MediaRange; marks: readonly Mark[]; duration: number }) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const pct = (t: number) => Math.max(0, Math.min(100, (t / duration) * 100));
  const from = pct(range.in ?? 0);
  return (
    <>
      {(range.in != null || range.out != null) && (
        <div
          className={`mp-range ${range.in == null ? "is-from-start" : ""} ${range.out == null ? "is-to-end" : ""}`}
          style={{ left: `${from}%`, width: `${pct(range.out ?? duration) - from}%` }}
        />
      )}
      {marks.map((m, i) => (
        <div key={i} className={`mp-mark ${m.done ? "is-done" : ""} ${m.fresh ? "is-fresh" : ""}`} style={{ left: `${pct(m.time)}%` }} />
      ))}
    </>
  );
}

/** What hangs over a timeline at `at`, 0 to 1. At both ends it stays inside. */
export function TimelineTip({ at, className, children }: { at: number; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current!;
    const room = tip.parentElement!.clientWidth;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(room - half, at * room))}px`;
  });
  return <div ref={ref} className={className}>{children}</div>;
}

/* ---------- Seekbar ---------- */

export interface SeekbarProps {
  time: number;
  duration: number;
  buffered: Array<[number, number]>;
  onSeek: (t: number) => void;
  range: MediaRange;
  marks: readonly Mark[];
  /** Extra tooltip content for the hovered time (video thumbnails). */
  preview?: (t: number) => ReactNode;
  onHover?: (t: number | null) => void;
}

export function Seekbar({ time, duration, buffered, onSeek, range, marks, preview, onHover }: SeekbarProps) {
  const { drag, hover, mark, handlers } = useScrub(duration, onSeek, marks);
  const known = Number.isFinite(duration) && duration > 0;
  const pct = (t: number) => (known ? `${Math.max(0, Math.min(100, (t / duration) * 100))}%` : "0%");
  const shown = drag ?? time;
  const tipAt = drag ?? hover;

  useEffect(() => { onHover?.(tipAt); }, [tipAt, onHover]);

  return (
    <div
      className={`mp-seek ${drag != null ? "is-dragging" : ""}`}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={known ? Math.floor(duration) : 0}
      aria-valuenow={Math.floor(shown)}
      aria-valuetext={`${formatTime(shown, duration)} of ${formatTime(duration)}`}
      {...handlers}
    >
      <div className="mp-seek__track">
        {buffered.map(([s, e], i) => (
          <div key={i} className="mp-seek__buffer" style={{ left: pct(s), width: known ? `${((e - s) / duration) * 100}%` : 0 }} />
        ))}
        <div className="mp-seek__fill" style={{ width: pct(shown) }} />
        <TimelineMarks range={range} marks={marks} duration={duration} />
      </div>
      <div className="mp-seek__knob" style={{ left: pct(shown) }} />
      {tipAt != null && known && (
        <TimelineTip className="mp-seek__tip" at={tipAt / duration}>
          {preview?.(tipAt)}
          <span className="mp-seek__tip-time">{formatTime(mark?.time ?? tipAt, duration)}</span>
          {mark && <span className="mp-seek__tip-note">{mark.text}</span>}
        </TimelineTip>
      )}
    </div>
  );
}

/* ---------- Volume ---------- */

export function volumeIcon(volume: number, muted: boolean): string {
  if (muted || volume === 0) return "speaker-x";
  return volume < 0.5 ? "speaker-low" : "speaker-high";
}

export function VolumeControl({ volume, muted, onVolume, onMute }: {
  volume: number; muted: boolean; onVolume: (v: number) => void; onMute: () => void;
}) {
  const level = muted ? 0 : volume;
  const silent = level === 0;
  return (
    <div className="mp-volume">
      <button type="button" className="mp-btn" onClick={onMute}
        aria-label={silent ? "Unmute" : "Mute"} title={silent ? "Unmute (M)" : "Mute (M)"}>
        <StateIcon name={volumeIcon(volume, muted)} size={18} />
      </button>
      <input
        className="mp-volume__range"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={level}
        aria-label="Volume"
        aria-valuetext={`${Math.round(level * 100)}%`}
        style={{ ["--mp-level" as string]: `${level * 100}%` }}
        onChange={(e) => onVolume(Number(e.currentTarget.value))}
      />
    </div>
  );
}

/* ---------- Menu panel ---------- */

/** Tallest a menu gets, and the space it keeps to the edge of the screen. */
const MENU_MAX = 420;
const MENU_EDGE = 8;

export function MenuPanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // It opens upwards inside the screen, which cuts off what sticks out. With
  // the desk below it the screen is much lower than the player.
  useLayoutEffect(() => {
    const el = ref.current!;
    const screen = el.closest(".mp__screen");
    if (!screen) return;
    const fit = () => {
      const box = screen.getBoundingClientRect();
      const anchor = el.parentElement!.getBoundingClientRect();
      el.style.maxHeight = `${Math.min(MENU_MAX, anchor.top - box.top - 2 * MENU_EDGE)}px`;
      el.style.right = `${Math.min(0, anchor.right - el.offsetWidth - box.left - MENU_EDGE)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(screen);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    // Focus the choice in force so the menu is usable from the keyboard.
    const first = ref.current?.querySelector<HTMLElement>("[aria-checked='true']") ?? ref.current?.querySelector<HTMLElement>("button, input");
    first?.focus();
    const onOutside = (e: PointerEvent) => {
      const at = e.target as Element;
      // The button that opened it closes it, and so does a click on the picture.
      if (!ref.current?.parentElement?.contains(at) && !at.closest(".mp__video")) close.current();
    };
    document.addEventListener("pointerdown", onOutside, true);
    return () => document.removeEventListener("pointerdown", onOutside, true);
  }, []);
  const move = (e: React.KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>("button, input") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to == null || !all.length) return;
    e.preventDefault();
    all[(to + all.length) % all.length].focus();
  };
  return (
    <div
      ref={ref}
      className="mp-menu"
      role="dialog"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        else move(e);
      }}
    >
      <div className="mp-menu__title">{title}</div>
      {children}
    </div>
  );
}

export function MenuItem({ checked, onClick, children, hint }: {
  checked?: boolean; onClick: () => void; children: ReactNode; hint?: ReactNode;
}) {
  const changed = useChanged(!!checked);
  return (
    <button type="button" className={`mp-menu__item ${checked ? "is-checked" : ""}`}
      role="menuitemradio" aria-checked={!!checked} onClick={onClick}>
      <span className="mp-menu__check" aria-hidden>{checked ? <Icon name="check" size={14} className={changed ? "mp-ticked" : undefined} /> : null}</span>
      <span className="mp-menu__label">{children}</span>
      {hint != null && <span className="mp-menu__hint">{hint}</span>}
    </button>
  );
}

export function SpeedList({ rate, onRate }: { rate: number; onRate: (r: number) => void }) {
  return (
    <div className="mp-menu__list" role="menu">
      {RATES.map((r) => (
        <MenuItem key={r} checked={Math.abs(r - rate) < 1e-6} onClick={() => onRate(r)}>
          {r === 1 ? "Normal" : formatRate(r)}
        </MenuItem>
      ))}
    </div>
  );
}

/* ---------- Bezel: transient feedback in the middle of the player ---------- */

export function BezelView({ bezel }: { bezel: Bezel | null }) {
  // The same one goes on while a key is held, or it would come in anew at
  // every repeat.
  if (!bezel) return null;
  return (
    <div className="mp-bezel" role="status" aria-live="polite">
      {bezel.icon && <Icon name={bezel.icon} size={20} />}
      <span>{bezel.text}</span>
    </div>
  );
}

/* ---------- Error panel ---------- */

export function ErrorPanel({ title, detail, passing, into, onRetry, onOpenExternal }: {
  title: string; detail: string; passing?: boolean; /** What would play instead, where the format is the trouble. */ into?: string; onRetry?: () => void; onOpenExternal?: () => void;
}) {
  const ask = useContext(AskFor);
  return (
    <div className="mp-error" role="alert">
      <Icon name="warning" size={26} />
      <p className="mp-error__title">{title}</p>
      <p className="mp-error__detail">{detail}</p>
      {!passing && <div className="mp-error__actions">
        {into && <AskForButton what={into} />}
        {onOpenExternal && <Button size="sm" variant={ask && into ? "secondary" : "primary"} icon="arrow-square-out" onClick={onOpenExternal}>Open with the system player</Button>}
        {onRetry && <Button size="sm" variant="secondary" icon="arrow-clockwise" onClick={onRetry}>Try again</Button>}
      </div>}
    </div>
  );
}

/* ---------- Shortcut sheet ---------- */

export function ShortcutSheet({ kind, onClose }: { kind: MediaKind; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <div
      ref={ref}
      className="mp-help"
      role="dialog"
      aria-label="Keyboard shortcuts"
      tabIndex={-1}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "?") { e.stopPropagation(); e.preventDefault(); onClose(); }
      }}
    >
      <div className="mp-help__card" onClick={(e) => e.stopPropagation()}>
        <div className="mp-help__head">
          <span>Keyboard shortcuts</span>
          <button type="button" className="mp-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button>
        </div>
        <div className="mp-help__grid">
          {SHORTCUTS.filter((g) => !g.kind || g.kind === kind).map((g) => (
            <section key={g.group}>
              <h3>{g.group}</h3>
              <dl>
                {g.rows.map(([k, v]) => (
                  <div key={k} className="mp-help__row"><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps the keyboard on the player. When the control that has it goes
 * away (a menu closes, the big play button has done its job, a note is
 * finished) focus falls to <body> and every shortcut stops working.
 */
export function useKeepFocus(ref: React.RefObject<HTMLElement>): void {
  const held = useRef<Element | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const onIn = (e: FocusEvent) => { held.current = e.target as Element; };
    el.addEventListener("focusin", onIn);
    if (el.contains(document.activeElement)) held.current = document.activeElement;
    return () => el.removeEventListener("focusin", onIn);
  }, [ref]);
  useEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (!document.activeElement || document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });
}

/** Keeps `data-tabbed` on the player while it has the focus and Tab brought
    it there. `:focus-visible` also matches when the app gives it the focus
    on open, and that ring would stay around the picture for the whole film. */
export function useTabbedRing(ref: React.RefObject<HTMLElement>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let tab = false;
    // WebKitGTK has no name for Shift+Tab in `key`.
    const onKey = (e: KeyboardEvent) => { tab = e.key === "Tab" || e.code === "Tab"; };
    const onPointer = () => { tab = false; };
    const onFocus = () => { if (tab) el.dataset.tabbed = ""; };
    const onBlur = () => { delete el.dataset.tabbed; };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    el.addEventListener("focus", onFocus);
    el.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      el.removeEventListener("focus", onFocus);
      el.removeEventListener("blur", onBlur);
    };
  }, [ref]);
}

/** Widths the stylesheet lays the player and its screen out by. */
const PLAYER_STEPS = [721] as const;
const SCREEN_STEPS = [401, 461, 521, 541, 621] as const;

/** Measures the player in `root`. The result goes on its `.mp__screen`. */
export function usePlayerWidths(root: React.RefObject<HTMLElement>): React.RefObject<HTMLDivElement> {
  const screen = useRef<HTMLDivElement>(null);
  useWidthSteps(root, PLAYER_STEPS);
  useWidthSteps(screen, SCREEN_STEPS);
  return screen;
}

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** True when a key press belongs to the control that has focus. Each kind
    keeps only what it acts on, so K still plays with the volume slider
    focused and Space does not press a button and play as well. */
export function belongsToControl(e: Pick<KeyboardEvent, "key"> & { target: EventTarget | null }): boolean {
  const t = e.target as HTMLElement;
  if (e.key === "Escape") return false;
  if (t instanceof HTMLInputElement) {
    if (t.type === "range") return SLIDER_KEYS.has(e.key);
    return t.type !== "checkbox" || e.key === " ";
  }
  if (t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable) return true;
  return t.tagName === "BUTTON" && (e.key === " " || e.key === "Enter");
}

/** What a key press on the player asks for, or null when it asks for nothing. */
export function actionFor(e: React.KeyboardEvent, kind: MediaKind): MediaAction | null {
  if (e.defaultPrevented || belongsToControl(e)) return null;
  const a = keyToAction(e, kind);
  if (a && e.repeat && !repeats(a)) { e.preventDefault(); return null; }
  return a;
}

/** Clicking a control with the mouse must not park focus on it, or the
    next Space press re-clicks it instead of pausing. Keyboard focus is
    unaffected. */
export function keepFocusOnPlayer(e: React.MouseEvent) {
  if ((e.target as HTMLElement).closest("button")) e.preventDefault();
}
