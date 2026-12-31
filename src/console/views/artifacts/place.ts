/* sparkBook · src/console/views/artifacts/place.ts
   How a view was left. Opening a session takes the view off the screen, and
   on the way back the user goes on where they were. */
import { useCallback, useLayoutEffect, useRef, useState } from "react";

const places = new Map<string, unknown>();
const scrolled = new Map<string, { top: number; thing?: string }>();

/** `useState` for a few things at once, kept under `key`. */
export function usePlace<T extends object>(key: string, fresh: T): [T, (to: Partial<T>) => void] {
  const [now, set] = useState(() => (places.get(key) as T | undefined) ?? fresh);
  const put = useCallback((to: Partial<T>) => set((was) => {
    const next = { ...was, ...to };
    places.set(key, next);
    return next;
  }), [key]);
  return [now, put];
}

/** For the element that scrolls. The keyboard goes back to the row it was on. */
export function useScrolled(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { top = 0, thing } = scrolled.get(key) ?? {};
    el.scrollTop = top;
    // Not away from a tab that was pressed to come here.
    if (thing && (document.activeElement ?? document.body) === document.body) {
      [...el.querySelectorAll<HTMLElement>("[data-thing]")].find((r) => r.dataset.thing === thing)?.querySelector<HTMLElement>("[data-row]")?.focus({ preventScroll: true });
    }
    return () => {
      const on = el.contains(document.activeElement) ? document.activeElement?.closest<HTMLElement>("[data-thing]")?.dataset.thing : undefined;
      scrolled.set(key, { top: el.scrollTop, thing: on });
    };
  }, [key]);
  return ref;
}
