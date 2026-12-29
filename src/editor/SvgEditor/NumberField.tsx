/* ============================================================
   sparkBook · src/editor/SvgEditor/NumberField.tsx
   A number to type, or to step with its arrows.
   ============================================================ */
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";

export function NumberField({ value, min = -Infinity, max = Infinity, onChange, ...rest }: {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max" | "onChange">) {
  // On the way to 1920 the field says 1, 19 and 192, and on the way to -5 it
  // says nothing. Put right while it is typed, 1 would turn into 16 and then
  // into 16920. So what is not in range yet stays here until it is, or until
  // the field is left.
  const [draft, setDraft] = useState<string | null>(null);
  // The value also changes from elsewhere, as with Undo. Then it counts.
  const ours = useRef(false);
  useEffect(() => {
    if (!ours.current) setDraft(null);
    ours.current = false;
  }, [value]);
  const hand = (next: number) => {
    ours.current = next !== value;
    if (ours.current) onChange(next);
  };
  const settle = () => {
    if (draft === null) return;
    setDraft(null);
    // In range, it has been handed on already.
    const near = Math.max(min, Math.min(max, +draft));
    if (draft.trim() && near !== +draft && Number.isFinite(near)) hand(near);
  };
  return (
    <input {...rest} type="number" value={draft ?? String(value)}
      min={Number.isFinite(min) ? min : undefined} max={Number.isFinite(max) ? max : undefined}
      onChange={(e) => {
        const typed = e.target.value;
        setDraft(typed);
        if (typed && +typed >= min && +typed <= max) hand(+typed);
      }}
      onKeyDown={(e) => { if (e.key === "Enter") settle(); }}
      onBlur={settle} />
  );
}
