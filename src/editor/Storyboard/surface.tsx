/* What the parts of a storyboard share: how to change the file, and a
   text field that keeps up with it. */
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState,
  type InputHTMLAttributes, type KeyboardEvent, type PointerEvent, type TextareaHTMLAttributes,
} from "react";
import { useDocs } from "@store/documents";
import type { ShotPatch } from "@/content/shots";

export type Change = (raw: string) => string;
export type ShotFieldName = "name" | "size" | "move" | "duration" | "action" | "voice" | "sound" | "frame";

export interface Surface {
  docId: string;
  docPath: string | null;
  aspect: string;
  /** Change the file. Text still being typed goes in first, so that the
      numbers of the shots mean what they meant when it was typed. */
  edit: (change: Change) => void;
  /** Change the file as one of those typed texts. */
  write: (change: Change) => void;
  patch: (index: number, patch: ShotPatch) => void;
  /** Fields with text that is not in the file yet. */
  pending: Set<() => void>;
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

const words = (text: string) => text.replace(/\s+/g, " ").trim();

interface Draft {
  text: string;
  /** Nothing typed here since the field got the keyboard. */
  clean: boolean;
  change: (text: string) => void;
  /** Put the text in the file now. */
  flush: () => void;
  /** Done typing: put it in the file and show what the file says. */
  end: () => void;
  /** Forget what was typed. */
  drop: () => void;
}

/**
 * The text of a field that is being typed in. It reaches the file after a
 * pause, so a burst of typing is one step to undo. `delay` null waits for
 * the field to be left.
 */
export function useDraft(value: string, commit: (text: string) => void, delay: number | null = 500): Draft {
  const { pending } = useSurface();
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef({ text: null as string | null, commit, timer: 0 });
  live.current.commit = commit;

  const flush = useCallback(() => {
    const l = live.current;
    window.clearTimeout(l.timer);
    if (pending.delete(flush) && l.text !== null) l.commit(l.text);
  }, [pending]);

  const drop = useCallback(() => {
    window.clearTimeout(live.current.timer);
    pending.delete(flush);
    live.current.text = null;
    setDraft(null);
  }, [pending, flush]);

  const change = useCallback((text: string) => {
    const l = live.current;
    l.text = text;
    setDraft(text);
    pending.add(flush);
    window.clearTimeout(l.timer);
    if (delay !== null) l.timer = window.setTimeout(flush, delay);
  }, [pending, flush, delay]);

  /* The same words coming back are our own: the field stays as typed,
     caret, trailing spaces and all. Anything else is a change made
     elsewhere, and the file wins. */
  useLayoutEffect(() => {
    const { text } = live.current;
    if (text !== null && words(text) !== words(value)) drop();
  }, [value, drop]);

  useEffect(() => flush, [flush]);

  return {
    text: draft ?? value, clean: draft === null, change, flush, drop,
    end: useCallback(() => { flush(); drop(); }, [flush, drop]),
  };
}

/** Ctrl+Z in a field nobody has typed in undoes the last change to the
    file, which is what an untouched field right after "Add shot" means. */
export function undoWhenClean(e: KeyboardEvent, clean: boolean, docId: string) {
  if (!clean || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  const redo = (key === "z" && e.shiftKey) || key === "y";
  if (key !== "z" && !redo) return;
  e.preventDefault();
  if (redo) useDocs.getState().redo(docId);
  else useDocs.getState().undo(docId);
}

type Common = { value: string; onCommit: (text: string) => void; field?: ShotFieldName };
type LineProps = Common & { delay?: number | null } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">;
type AreaProps = Common & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">;

export function LineInput({ value, onCommit, field, delay, className, ...rest }: LineProps) {
  const { docId } = useSurface();
  const draft = useDraft(value, onCommit, delay);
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
        undoWhenClean(e, draft.clean, docId);
      }}
    />
  );
}

/** A text area as tall as its text. The copy behind it in the same grid
    cell sets the height, so nothing has to be measured. */
export function GrowingText({ value, onCommit, field, className, ...rest }: AreaProps) {
  const { docId } = useSurface();
  const draft = useDraft(value, onCommit);
  return (
    <div className={`shots__grow ${className ?? ""}`} data-text={`${draft.text || rest.placeholder} `}>
      <textarea
        rows={1}
        {...rest}
        data-field={field}
        value={draft.text}
        onChange={(e) => draft.change(e.target.value)}
        onBlur={draft.end}
        onKeyDown={(e) => undoWhenClean(e, draft.clean, docId)}
      />
    </div>
  );
}
