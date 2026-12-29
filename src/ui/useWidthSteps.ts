/* ============================================================
   sparkBook · src/ui/useWidthSteps.ts
   Layout by the width a surface has, for its stylesheet.

   `@container` rules would do, but WebKitGTK compares them with the
   width multiplied by the page's scale. On a desktop with larger text,
   or with the app zoomed in, a narrow surface got the wide layout.
   ============================================================ */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Keeps `data-from` on the element in `ref`: every one of `steps`, in
 * pixels, that its content is at least as wide as. A stylesheet asks for
 * `[data-from~="720"]`, inside `:where()` so that the rule stays as weak
 * as it was.
 */
export function useWidthSteps(ref: RefObject<HTMLElement>, steps: readonly number[]): void {
  const watched = useRef<{ el: HTMLElement; stop: () => void } | null>(null);
  // After every render, because the element may not be in the first one.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === (watched.current?.el ?? null)) return;
    watched.current?.stop();
    watched.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientWidth === 0) return; // hidden
      const { paddingLeft, paddingRight } = getComputedStyle(el);
      const width = el.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0);
      const from = steps.filter((step) => width >= step).join(" ");
      if (el.dataset.from !== from) el.dataset.from = from;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    watched.current = { el, stop: () => ro.disconnect() };
  });
  useEffect(() => () => {
    watched.current?.stop();
    watched.current = null;
  }, []);
}
