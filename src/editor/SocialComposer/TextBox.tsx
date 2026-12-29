/* ============================================================
   sparkBook · src/editor/SocialComposer/TextBox.tsx

   Text fields that follow the file. Each keeps what was typed as it was
   typed (the file drops blank lines around a text, a field must not) and
   takes the file's text when that says something else.

   Ctrl+Z goes through the document's history, never the field's own. The
   browser forgets that one whenever the text is set from outside, and to
   the document each step back in it is one more change.
   ============================================================ */
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { tidyText } from "@/content/post";
import { undoWay, type UndoWay } from "../SvgEditor/undoKeys";
import { runsOf, type Layer } from "./runs";

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Where a caret at `at` in `was` belongs once the text is `now`. */
export function followCaret(was: string, now: string, at: number): number {
  let head = 0;
  while (head < at && was[head] === now[head]) head++;
  if (head === at) return at;
  let tail = 0;
  const most = Math.min(was.length, now.length) - head;
  while (tail < most && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return was.length - at <= tail ? now.length - (was.length - at) : Math.min(at, now.length);
}

/** Where the caret goes when an undo or redo made `now` of `was`: behind
    what changed. */
export function changeEnd(was: string, now: string): number {
  const short = Math.min(was.length, now.length);
  let head = 0;
  while (head < short && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < short - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  // Two texts that share little more than a full stop are not one text with
  // a change in it.
  return head + tail < short / 2 ? now.length : now.length - tail;
}

function useFollowing(value: string, tidy: (text: string) => string, onUndo: (way: UndoWay) => void) {
  const ref = useRef<Field>(null);
  const [text, setText] = useState(value);
  const moved = useRef<[number, number] | null>(null);

  if (tidy(text) !== tidy(value)) {
    const el = ref.current;
    if (el && el === document.activeElement) {
      moved.current = [followCaret(text, value, el.selectionStart ?? 0), followCaret(text, value, el.selectionEnd ?? 0)];
    }
    setText(value);
  }
  useLayoutEffect(() => {
    if (moved.current) ref.current?.setSelectionRange(...moved.current);
    moved.current = null;
  }, [text]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const way = undoWay(e);
    if (!way || e.nativeEvent.isComposing) return;
    e.preventDefault();
    // Blank space at the ends is only here, so only here can it be undone.
    if (way === "undo" && text !== value) setText(value);
    else onUndo(way);
  };

  return { ref, text, setText, onKeyDown };
}

interface LineProps {
  value: string;
  onChange: (text: string) => void;
  onUndo: (way: UndoWay) => void;
  label: string;
  placeholder?: string;
  className?: string;
}

const trim = (s: string) => s.trim();

export const LineInput = forwardRef<HTMLInputElement, LineProps>(function LineInput(
  { value, onChange, onUndo, label, placeholder, className }, outer,
) {
  const { ref, text, setText, onKeyDown } = useFollowing(value, trim, onUndo);
  useImperativeHandle(outer, () => ref.current as HTMLInputElement);
  return (
    <input
      ref={ref as React.RefObject<HTMLInputElement>}
      dir="auto"
      className={className}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      spellCheck
      onKeyDown={onKeyDown}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value); }}
    />
  );
});

interface BoxProps extends LineProps {
  id: string;
  /** What to mark in `text`. */
  marks: (text: string) => Layer[];
  describedBy?: string;
}

export const TextBox = forwardRef<HTMLTextAreaElement, BoxProps>(function TextBox(
  { value, onChange, onUndo, label, placeholder, id, marks, describedBy }, outer,
) {
  const { ref, text, setText, onKeyDown } = useFollowing(value, tidyText, onUndo);
  useImperativeHandle(outer, () => ref.current as HTMLTextAreaElement);
  // `marks` counts from the start of the tidied text.
  const lead = Math.max(0, text.indexOf(value));
  const layers = marks(value).map((l) => ({ ...l, from: l.from + lead, to: l.to + lead }));

  return (
    <div className="soc-box">
      <div className="soc-box__paint" dir="auto" aria-hidden>
        {layers.length
          ? runsOf(text.length, layers).map((r) => (
            r.tone ? <mark key={r.from} className={`is-${r.tone}`}>{text.slice(r.from, r.to)}</mark> : text.slice(r.from, r.to)
          ))
          : text}
        {"\u200b"}
      </div>
      <textarea
        ref={ref as React.RefObject<HTMLTextAreaElement>}
        id={id}
        dir="auto"
        className="soc-box__text"
        value={text}
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={placeholder}
        spellCheck
        onKeyDown={onKeyDown}
        onChange={(e) => { setText(e.target.value); onChange(e.target.value); }}
      />
    </div>
  );
});
