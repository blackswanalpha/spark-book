/* A clock for things that play: it ticks once per drawn frame, outside of
   React, and stops with the component. */
import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";

/** The longest step one frame may take, in seconds. A tab that was in the
    background goes on where it was instead of jumping ahead. */
const MAX_STEP = 0.1;

/** Space plays and pauses, but on a button that was reached with the
    keyboard it presses that. A click never leaves the keyboard on one, see
    `keepKeys`. */
export const ownsSpace = (target: EventTarget) => (target as Element).tagName === "BUTTON";

/** For a press on the bar: the keyboard stays with, or comes back to, the
    surface whose keys these buttons are. */
export const keepKeys = (surface: RefObject<HTMLElement>) => (e: MouseEvent) => {
  e.preventDefault();
  surface.current?.focus({ preventScroll: true });
};

/** `tick` gets the seconds since the last frame and returns false to stop. */
export function useClock(tick: (seconds: number) => boolean) {
  const [playing, setPlaying] = useState(false);
  const live = useRef(tick);
  live.current = tick;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const seconds = Math.min(MAX_STEP, Math.max(0, (now - last) / 1000));
      last = now;
      if (live.current(seconds)) frame = requestAnimationFrame(step);
      else setPlaying(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return { playing, setPlaying, toggle: useCallback(() => setPlaying((p) => !p), []) };
}
