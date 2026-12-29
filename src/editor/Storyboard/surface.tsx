/* What the parts of a storyboard share: how to change the file, and a
   text field that keeps up with it. */
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState,
  type InputHTMLAttributes, type KeyboardEvent, type PointerEvent, type TextareaHTMLAttributes,
} from "react";
import { formatLength, type ShotPatch } from "@/content/shots";
import { undoWay, type UndoWay } from "../SvgEditor/undoKeys";

export type Change = (raw: string) => string;
export type ShotFieldName = "name" | "size" | "move" | "duration" | "action" | "voice" | "sound" | "frame";

export interface Surface {
  docPath: string | null;
  aspect: string;
  /** How many shots there are. */
  count: number;
  /** Change the file. Text still being typed goes in first, so that the
      numbers of the shots mean what they meant when it was typed. */
  edit: (change: Change) => void;
  /** Change the file as one of those typed texts. */
  write: (change: Change) => void;
  patch: (index: number, patch: ShotPatch) => void;
  /** Fields with text that is not in the file yet. */
  pending: Set<() => void>;
  /** Makes the fields with a text of their own show the file's again. */
  drafts: Set<() => void>;
  /** Go through the history of the file. */
  step: (way: UndoWay) => void;
  select: (index: number) => void;
  addAfter: (index: number, field?: ShotFieldName) => void;
  duplicate: (index: number) => void;
  move: (from: number, to: number) => void;
  remove: (index: number) => void;
  /** Ask for a picture for a shot. */
  chooseFrame: (index: number) => void;
  pasteFrame: (index: number) => void;
  openFrame: (frame: string) => void;
  startReorder: (e: PointerEvent, index: number) => void;
}

const Context = createContext<Surface | null>(null);
export const SurfaceProvider = Context.Provider;
export const useSurface = () => useContext(Context)!;

/** A length as its field shows it. */
export const lengthText = (seconds: number | null) => (seconds === null ? "" : formatLength(seconds));

/** Where in the file the text of a field is. */
export interface Source {
  read: (raw: string) => string;
  /** The file with `text` in it, or as it is when the text is of no use. */
  write: (raw: string, text: string) => string;
  /** It belongs to a shot, which is found by its number. */
  ofShot?: boolean;
}

interface Draft {
  text: string;
  /** Nothing typed here since the field got the keyboard. */
  clean: boolean;
  change: (text: string) => void;
  /** Put the text in the file now. */
  flush: () => void;
  /** Done typing: put it in the file and show what the file says. */
  end: () => void;
  /**
   * Ctrl+Z goes through the history of the file, never the field's own. The
   * browser forgets that one whenever the text is set from outside, and to
   * the file each step back in it is one more change.
   */
  onUndoKey: (e: KeyboardEvent) => void;
}

/**
 * The text of a field that is being typed in. It reaches the file after a
 * pause, so a burst of typing is one step to undo. `delay` null waits for
 * the field to be left.
 */
export function useDraft(value: string, source: Source, delay: number | null = 500): Draft {
  const { pending, drafts, write, step, count } = useSurface();
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef({
    value, source, count,
    text: null as string | null,
    /** The text as it last went into the file. */
    written: "",
    /** What the file made of that. */
    echo: "",
    /** How many shots there were when the typing began. */
    among: 0,
    timer: 0,
  }).current;
  Object.assign(live, { value, source, count });

  const flush = useCallback(() => {
    window.clearTimeout(live.timer);
    const { text } = live;
    if (!pending.delete(flush) || text === null) return;
    write((raw) => {
      const next = live.source.write(raw, text);
      if (next !== raw) {
        live.written = text;
        live.echo = live.source.read(next);
      }
      return next;
    });
  }, [live, pending, write]);

  const drop = useCallback(() => {
    window.clearTimeout(live.timer);
    pending.delete(flush);
    drafts.delete(drop);
    live.text = null;
    setDraft(null);
  }, [live, pending, drafts, flush]);

  const change = useCallback((text: string) => {
    if (live.text === null) {
      live.written = live.value;
      live.echo = live.value;
      live.among = live.count;
    }
    live.text = text;
    setDraft(text);
    pending.add(flush);
    drafts.add(drop);
    window.clearTimeout(live.timer);
    if (delay !== null) live.timer = window.setTimeout(flush, delay);
  }, [live, pending, drafts, flush, drop, delay]);

  /* While the file says what it made of this text, the field stays as typed,
     caret, trailing spaces and all. Anything else is a change made elsewhere:
     the file wins, unless there is typing to go in after it. */
  const stale = draft !== null && (
    (source.ofShot && count !== live.among) || (value !== live.echo && !pending.has(flush))
  );
  useLayoutEffect(() => { if (stale) drop(); }, [stale, drop]);

  useEffect(() => () => { flush(); drafts.delete(drop); }, [flush, drafts, drop]);

  const onUndoKey = (e: KeyboardEvent) => {
    const way = undoWay(e);
    if (!way || e.nativeEvent.isComposing) return;
    e.preventDefault();
    flush();
    if (way === "undo" && live.text !== null && live.text !== live.written) {
      // Blank space, or no length at all. It is only here, so only here can
      // it be taken back.
      live.text = live.written;
      setDraft(live.written);
      return;
    }
    step(way);
  };

  return {
    text: draft === null || stale ? value : draft, clean: draft === null, change, flush, onUndoKey,
    end: useCallback(() => { flush(); drop(); }, [flush, drop]),
  };
}

type Common = { value: string; source: Source; field?: ShotFieldName };
type LineProps = Common & { delay?: number | null } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">;
type AreaProps = Common & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">;

export function LineInput({ value, source, field, delay, className, ...rest }: LineProps) {
  const draft = useDraft(value, source, delay);
  return (
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      {...rest}
      data-field={field}
      className={`shots__input ${className ?? ""}`}
      value={draft.text}
      onChange={(e) => draft.change(e.target.value)}
      onBlur={draft.end}
      onKeyDown={(e) => {
        if (e.key === "Enter") draft.flush();
        draft.onUndoKey(e);
      }}
    />
  );
}

/** A text area as tall as its text. The copy behind it in the same grid
    cell sets the height, so nothing has to be measured. */
export function GrowingText({ value, source, field, className, ...rest }: AreaProps) {
  const draft = useDraft(value, source);
  return (
    <div className={`shots__grow ${className ?? ""}`} data-text={`${draft.text || rest.placeholder} `}>
      <textarea
        rows={1}
        {...rest}
        data-field={field}
        value={draft.text}
        onChange={(e) => draft.change(e.target.value)}
        onBlur={draft.end}
        onKeyDown={draft.onUndoKey}
      />
    </div>
  );
}
