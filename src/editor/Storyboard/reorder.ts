/* Dragging a shot to another place, by its handle or its picture. Pointer
   events rather than HTML drag and drop, which the host takes over for
   files. */
import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

/** Pixels before a press on a picture is a drag and no longer a click. */
const THRESHOLD = 5;
/** Distance from the edge at which the list starts to scroll. */
const EDGE = 48;

interface Drag {
  from: number;
  x: number;
  y: number;
  scroll: number;
  /** The shot being dragged, once it moves. */
  card: HTMLElement | null;
  /** Middles of all shots, in the coordinates of the scrolled content. */
  spots: Array<{ x: number; y: number; top: number; bottom: number }>;
  to: number;
  mark: HTMLElement | null;
}

/**
 * Where a shot dropped at (x, y) goes, as an index in the list without it.
 * Shots read left to right and then down, so what counts is how many of
 * the others come before the pointer in that order.
 */
export function dropIndex(
  spots: ReadonlyArray<{ x: number; top: number; bottom: number; y: number }>,
  from: number, x: number, y: number, stacked: boolean,
): number {
  return spots.filter((s, i) => {
    if (i === from) return false;
    if (stacked) return s.y < y;
    return s.bottom < y || (s.top <= y && s.x < x);
  }).length;
}

export function useReorder(
  scroller: RefObject<HTMLElement>, stacked: boolean, onMove: (from: number, to: number) => void,
) {
  const live = useRef({ stacked, onMove });
  live.current = { stacked, onMove };
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);

  return useCallback((e: ReactPointerEvent, from: number) => {
    const box = scroller.current;
    if (!box || e.button !== 0) return;
    const d: Drag = {
      from, to: from, x: e.clientX, y: e.clientY, scroll: box.scrollTop, card: null, spots: [], mark: null,
    };
    let pointer = { x: e.clientX, y: e.clientY };
    let frame = 0;
    const cards = () => [...box.querySelectorAll<HTMLElement>("[data-shot]")];

    const place = () => {
      const origin = box.getBoundingClientRect();
      d.card!.style.transform =
        `translate(${pointer.x - d.x}px, ${pointer.y - d.y + box.scrollTop - d.scroll}px)`;
      const to = dropIndex(
        d.spots, from, pointer.x - origin.left, pointer.y - origin.top + box.scrollTop, live.current.stacked,
      );
      if (to === d.to && (d.mark || to === from)) return;
      d.to = to;
      d.mark?.removeAttribute("data-drop");
      d.mark = to === from ? null : cards()[to] ?? null;
      d.mark?.setAttribute("data-drop", to < from ? "before" : "after");
    };
    const scroll = () => {
      const { top, bottom } = box.getBoundingClientRect();
      const by = Math.min(0, pointer.y - top - EDGE) + Math.max(0, pointer.y - bottom + EDGE);
      if (by) {
        box.scrollTop += by / 4;
        place();
      }
      frame = requestAnimationFrame(scroll);
    };
    const start = () => {
      const origin = box.getBoundingClientRect();
      const all = cards();
      d.card = all[from];
      d.spots = all.map((card) => {
        const r = card.getBoundingClientRect();
        const top = r.top - origin.top + box.scrollTop;
        return { x: r.left - origin.left + r.width / 2, y: top + r.height / 2, top, bottom: top + r.height };
      });
      d.card.setAttribute("data-dragging", "");
      box.setAttribute("data-reordering", "");
      frame = requestAnimationFrame(scroll);
    };
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (!d.card) {
        if (Math.hypot(pointer.x - d.x, pointer.y - d.y) < THRESHOLD) return;
        start();
      }
      place();
    };
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey, true);
      cancelAnimationFrame(frame);
      stop.current = () => {};
      if (!d.card) return;
      d.card.style.transform = "";
      d.card.removeAttribute("data-dragging");
      d.mark?.removeAttribute("data-drop");
      box.removeAttribute("data-reordering");
      if (keep && d.to !== from) live.current.onMove(from, d.to);
    };
    const up = () => {
      // The release of a drag is a click on the picture too.
      if (d.card) {
        const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      }
      end(true);
    };
    const cancel = () => end(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !d.card) return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    stop.current();
    stop.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
  }, [scroller]);
}
