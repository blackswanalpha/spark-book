/* ============================================================
   sparkBook · src/editor/PostsBoard/drag.ts

   Dragging a card with the pointer. Not HTML drag and drop: the desktop
   host takes those events for files dropped on the window.

   An element with `data-drop` takes cards. Its value is handed to `onDrop`,
   which says whether the card goes there. If not, it glides back.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { glide } from "@motion/index";

const SLOP = 4;
const EDGE = 48;
const FASTEST = 14;

export interface Dragging { path: string; over: string | null }

function scrollerOf(el: Element): Element | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

export function useCardDrag(onDrop: (path: string, target: string, ghost: HTMLElement) => boolean) {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>, path: string) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const card = e.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = e;
    const box = card.getBoundingClientRect();
    let [x, y] = [startX, startY];
    let ghost: HTMLElement | null = null;
    let over: string | null = null;
    let frame = 0;
    let scroller: Element | null = null;

    const aim = () => {
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
      if (target !== over) setDragging({ path, over: over = target });
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!scroller) return;
      const { top, bottom } = scroller.getBoundingClientRect();
      const past = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0;
      if (!past) return;
      scroller.scrollTop += (Math.max(-EDGE, Math.min(EDGE, past)) / EDGE) * FASTEST;
    };
    const begin = () => {
      ghost = card.cloneNode(true) as HTMLElement;
      ghost.classList.add("pb-ghost");
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
      document.body.append(ghost);
      card.setPointerCapture?.(pointerId);
      scroller = scrollerOf(card);
      frame = requestAnimationFrame(scroll);
      // The edge and the wheel both move what is under a pointer that rests.
      window.addEventListener("scroll", aim, true);
      setDragging({ path, over: null });
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      [x, y] = [ev.clientX, ev.clientY];
      if (!ghost) {
        if (Math.hypot(x - startX, y - startY) < SLOP) return;
        begin();
      }
      ghost!.style.transform = `translate(${x - startX}px, ${y - startY}px)`;
      aim();
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", aim, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", back);
      window.removeEventListener("blur", back);
      window.removeEventListener("keydown", onKey, true);
      stop.current = null;
      if (ghost) setDragging(null);
    };
    const back = () => {
      end();
      if (!ghost) return;
      const els = [ghost];
      glide(els, () => { ghost!.remove(); els[0] = card; });
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!ghost) return end();
      // The click that follows a drag would open the post.
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true));
      if (over === null) return back();
      end();
      if (drop.current(path, over, ghost)) ghost.remove();
      else back();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !ghost) return;
      ev.preventDefault();
      ev.stopPropagation();
      back();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", back);
    window.addEventListener("blur", back);
    window.addEventListener("keydown", onKey, true);
    stop.current = () => { end(); ghost?.remove(); };
  };

  return { dragging, onPointerDown };
}
