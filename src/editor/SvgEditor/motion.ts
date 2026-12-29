/* ============================================================
   sparkBook · src/editor/SvgEditor/motion.ts
   Movement a stylesheet cannot start, for the visual editors.
   ============================================================ */

import { useLayoutEffect, useRef, type RefObject } from "react";

/** Move `el` from where `from` puts it to where its own rules have it. The
    page is laid out as it ends from the first frame, so nothing waits for
    this. `time` and `ease` are tokens, which are 0 with reduced motion. */
export function arrive(el: Element | null, from: Keyframe, time = "--t-med", ease = "--ease-out"): void {
  if (!el?.animate) return;
  const tokens = getComputedStyle(document.documentElement);
  const duration = parseFloat(tokens.getPropertyValue(time));
  if (duration > 0) el.animate([from, {}], { duration, easing: tokens.getPropertyValue(ease).trim() });
}

/** Put `el` where it is going, for what cannot wait or measure it on its way. */
export function settle(el: Element | null | undefined): void {
  el?.getAnimations?.().forEach((a) => a.finish());
}

/** Shake `el`: what was asked of it cannot be done. */
export function refuse(el: Element | null): void {
  if (!el?.animate) return;
  const duration = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--t-slow"));
  if (duration > 0) {
    el.animate(["0", "-4px", "4px", "-4px", "4px", "0"].map((x) => ({ translate: x })), { duration, easing: "ease-in-out" });
  }
}

/** Slide the children of `list` to their new places when `order` changes. */
export function useGlide(list: RefObject<HTMLElement>, order: string): void {
  const tops = useRef(new Map<Element, number>());
  useLayoutEffect(() => {
    const was = tops.current;
    tops.current = new Map();
    if (!list.current) return;
    for (const el of list.current.children) {
      const top = (el as HTMLElement).offsetTop - list.current.offsetTop;
      const from = was.get(el);
      tops.current.set(el, top);
      if (from !== undefined && from !== top) arrive(el, { translate: `0 ${from - top}px` });
    }
  }, [list, order]);
}
