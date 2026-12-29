/* ============================================================
   sparkBook · src/editor/SvgEditor/room.ts
   How much width a visual editor has for its panels.

   The sidebar takes a share of the window that no media query can
   see. A container query could, but WebKitGTK compares it with a width
   multiplied by the page zoom, so on a desktop with larger text a
   narrow editor counts as a wide one. The width is measured instead.
   ============================================================ */
import { useLayoutEffect, useState, type RefObject } from "react";

export type Room = "wide" | "narrow" | "tight";

/** The room in `root`, for its `data-room`: "tight" up to `tight` pixels,
    "narrow" up to `narrow`. */
export function useRoom(root: RefObject<HTMLElement>, narrow = 720, tight = 560): Room {
  const [room, setRoom] = useState<Room>("wide");
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width > 0) setRoom(width <= tight ? "tight" : width <= narrow ? "narrow" : "wide");
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root, narrow, tight]);
  return room;
}
