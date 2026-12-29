/* ============================================================
   sparkBook · src/ui/reorder.ts
   Reorder a strip or a list by dragging. Pointer events rather than
   HTML drag and drop: the webview keeps the latter for files dragged
   in from the system.
   ============================================================ */

import { flushSync } from "react-dom";
import { glide } from "@motion/index";

/** Pointer travel before a press becomes a drag. */
const DRAG_START = 5;

/**
 * Start following a press on `e.currentTarget`. `items` gives the
 * siblings in order, each carrying its id in `data-id`; `onMove` is
 * called every time the dragged one should take another's place.
 */
export function startReorder(
  e: React.PointerEvent<HTMLElement>,
  opts: { axis: "x" | "y"; id: string; items: () => HTMLElement[]; onMove: (id: string, to: number) => void },
) {
  if (e.button !== 0) return;
  const { axis, id, items, onMove } = opts;
  const el = e.currentTarget;
  const at = (ev: { clientX: number; clientY: number }) => (axis === "x" ? ev.clientX : ev.clientY);
  const start = at(e);
  let dragging = false;

  const onPointerMove = (ev: PointerEvent) => {
    const pos = at(ev);
    if (!dragging) {
      if (Math.abs(pos - start) < DRAG_START) return;
      dragging = true;
      el.setPointerCapture(ev.pointerId);
      el.classList.add("is-dragging");
    }
    const els = items();
    const from = els.findIndex((x) => x.dataset.id === id);
    // Where each one belongs, not where it is on its way there.
    const spans = els.map((x) => {
      const r = x.getBoundingClientRect();
      const [dx = 0, dy = 0] = (getComputedStyle(x).translate ?? "").split(" ").map((n) => parseFloat(n) || 0);
      return axis === "x" ? { a: r.left - dx, b: r.right - dx } : { a: r.top - dy, b: r.bottom - dy };
    });
    const over = spans.findIndex((r) => pos >= r.a && pos < r.b);
    if (over < 0 || over === from) return;
    // Past the middle of the neighbour, or a large one would swap back
    // and forth under a pointer that is standing still.
    const mid = (spans[over].a + spans[over].b) / 2;
    if (over > from ? pos > mid : pos < mid) glide(els, () => flushSync(() => onMove(id, over)));
  };
  const stop = () => {
    el.classList.remove("is-dragging");
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    // The click that ends a drag is not a click on the item.
    if (dragging) window.addEventListener("click", swallow, { capture: true, once: true });
    if (dragging) setTimeout(() => window.removeEventListener("click", swallow, true));
  };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

const swallow = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
