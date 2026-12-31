/* ============================================================
   sparkBook · src/console/useHeld.ts
   Lists that change by themselves put another row under a pointer that is
   about to press. While it moves, and a moment longer, they stay as they are.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

const MOMENT = 2_000;

/** Whether the pointer is at work in an element, and what that has to listen to. */
export function usePointerHold() {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const at = useRef<{ x: number; y: number } | null>(null);
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHeld(false), MOMENT);
    setHeld(true);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const on = useMemo(() => ({
    // The browser reports a pointer that stands still too, when something moves under it.
    onPointerMove: ({ clientX: x, clientY: y }: PointerEvent) => {
      if (at.current?.x === x && at.current.y === y) return;
      at.current = { x, y };
      hold();
    },
    onWheel: hold,
    onPointerLeave: () => { clearTimeout(timer.current); at.current = null; setHeld(false); },
  }), [hold]);
  return { held, on };
}

/** `value` as it was before it was held. */
export function useHeld<T>(value: T, held: boolean): T {
  const last = useRef(value);
  if (!held) last.current = value;
  return last.current;
}
