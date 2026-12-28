/* ============================================================
   sparkBook · src/editor/SocialComposer/TextBox.tsx

   Text fields that follow the file. Each keeps what was typed as it was
   typed (the file drops blank lines around a text, a field must not) and
   takes the file's text when that says something else.
   ============================================================ */
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { tidyText } from "@/content/post";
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

function useFollowing(value: string, tidy: (text: string) => string) {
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

  return { ref, text, setText };
}

interface LineProps {
  value: string;
  onChange: (text: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}

const trim = (s: string) => s.trim();

export function LineInput({ value, onChange, label, placeholder, className }: LineProps) {
  const { ref, text, setText } = useFollowing(value, trim);
  return (
    <input
      ref={ref as React.RefObject<HTMLInputElement>}
      className={className}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      spellCheck
      onChange={(e) => { setText(e.target.value); onChange(e.target.value); }}
    />
  );
}

interface BoxProps extends LineProps {
  id: string;
  /** What to mark in `text`. */
  marks: (text: string) => Layer[];
  describedBy?: string;
}

export const TextBox = forwardRef<HTMLTextAreaElement, BoxProps>(function TextBox(
  { value, onChange, label, placeholder, id, marks, describedBy }, outer,
) {
  const { ref, text, setText } = useFollowing(value, tidyText);
  useImperativeHandle(outer, () => ref.current as HTMLTextAreaElement);
  // `marks` counts from the start of the tidied text.
  const lead = Math.max(0, text.indexOf(value));
  const layers = marks(value).map((l) => ({ ...l, from: l.from + lead, to: l.to + lead }));

  return (
    <div className="soc-box">
      <div className="soc-box__paint" aria-hidden>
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
        className="soc-box__text"
        value={text}
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={placeholder}
        spellCheck
        onChange={(e) => { setText(e.target.value); onChange(e.target.value); }}
      />
    </div>
  );
});
