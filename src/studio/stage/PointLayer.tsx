/* ============================================================
   sparkBook · src/studio/stage/PointLayer.tsx
   Over a picture, a film or a page: drag to mark an area, or click. With
   the keyboard the arrows move a box, and Enter takes what is in it.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import type { OpenDoc } from "@store/documents";
import { focusBox } from "../focus";
import { stamp, useMarks } from "../marks";
import { stageMode } from "../kinds";
import { areaOf, markOf, rangeOf, pictureOf, shareAt, targetAt, type Target } from "./point";

/** A hand moves this far in a click. */
const CLICK = 5;
/** How far an arrow key goes. */
const STEP = 16;

/** Corners on the screen. */
interface Box { x1: number; y1: number; x2: number; y2: number }

export function PointLayer({ doc }: { doc: OpenDoc }) {
  const layer = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number; el: Target } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  /** What the box of the arrow keys is on. */
  const byKeys = useRef<Target | null>(null);
  const { add, setPointing } = useMarks.getState();
  const mode = stageMode(doc);
  const film = mode === "video";
  const range = film ? rangeOf(doc) : null;
  /** Where a part of the film begins. */
  const [start, setStart] = useState<number | null>(null);
  const [early, setEarly] = useState(false);
  const theFilm = () => document.querySelector<HTMLVideoElement>(".stage video");
  const moment = () => theFilm()?.currentTime ?? 0;
  const now = () => {
    const el = theFilm();
    if (el && doc.path) add(markOf(doc.path, el, { x: 0, y: 0 }, null));
  };
  const stretch = () => {
    if (start === null) { setStart(moment()); return; }
    const [first, last] = [start, moment()].sort((a, b) => a - b).map(stamp);
    if (first === last) { setEarly(true); return; }
    if (doc.path) add({ path: doc.path, label: `${first} to ${last}`, say: `from ${first} to ${last}`, part: true });
  };

  useEffect(() => {
    theFilm()?.pause();
    layer.current?.focus({ preventScroll: true });
  }, []);

  /** What lies under the layer there. It is on top, and steps aside. */
  const under = (x: number, y: number) => {
    const el = layer.current!;
    el.style.pointerEvents = "none";
    const target = targetAt(x, y);
    el.style.pointerEvents = "";
    return target;
  };
  const inFront = () => {
    const r = layer.current!.getBoundingClientRect();
    return under(r.left + r.width / 2, r.top + r.height / 2);
  };
  /** The part of the picture that is in sight. */
  const sight = (el: Target): Box => {
    const [p, r] = [pictureOf(el), layer.current!.getBoundingClientRect()];
    return { x1: Math.max(p.left, r.left), y1: Math.max(p.top, r.top), x2: Math.min(p.right, r.right), y2: Math.min(p.bottom, r.bottom) };
  };
  const take = (el: Target, a: { x: number; y: number }, b: { x: number; y: number } | null) => {
    if (!doc.path) return;
    const at = shareAt(el, a.x, a.y);
    const area = b && areaOf(at, shareAt(el, b.x, b.y));
    add(markOf(doc.path, el, at, area && area.w > 0 && area.h > 0 ? area : null));
  };
  const page = () => { const el = inFront(); if (el && doc.path) add(markOf(doc.path, el, { x: 0, y: 0 }, null)); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== layer.current || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter" && box && byKeys.current) {
      e.preventDefault();
      take(byKeys.current, { x: box.x1, y: box.y1 }, { x: box.x2, y: box.y2 });
      return;
    }
    const by = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
    const el = by && (byKeys.current ??= inFront());
    if (!by || !el) return;
    // The player and the page go by the same keys.
    e.preventDefault();
    e.stopPropagation();
    const s = sight(el);
    const [w, h] = [s.x2 - s.x1, s.y2 - s.y1];
    if (!box) { setBox({ x1: s.x1 + w * 0.3, y1: s.y1 + h * 0.3, x2: s.x1 + w * 0.7, y2: s.y1 + h * 0.7 }); return; }
    const fit = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
    if (e.shiftKey) {
      setBox({ ...box, x2: fit(box.x2 + by[0], box.x1 + STEP, s.x2), y2: fit(box.y2 + by[1], box.y1 + STEP, s.y2) });
    } else {
      const [dx, dy] = [fit(by[0], s.x1 - box.x1, s.x2 - box.x2), fit(by[1], s.y1 - box.y1, s.y2 - box.y2)];
      setBox({ x1: box.x1 + dx, y1: box.y1 + dy, x2: box.x2 + dx, y2: box.y2 + dy });
    }
  };

  const said = early && start !== null ? `It starts at ${stamp(start)}. Move past that first.`
    : start !== null ? `From ${stamp(start)}. Go to where it ends.`
    : byKeys.current && box ? "Arrows move it, with Shift they size it, Enter takes it"
    : film ? "Drag over an area" : mode === "pdf" ? "Drag over the page" : "Drag over what you mean, or click it";
  const off = layer.current?.getBoundingClientRect();
  return (
    <div
      ref={layer}
      className={`point ${film ? "is-film" : ""}`}
      tabIndex={-1}
      role="group"
      aria-label="Point at what you mean. The arrow keys move a box, with Shift they size it, and Enter takes it."
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest(".point__say")) return;
        const el = under(e.clientX, e.clientY);
        if (!el) return;
        byKeys.current = null;
        from.current = { x: e.clientX, y: e.clientY, el };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f) return;
        const pic = pictureOf(f.el);
        const [x1, x2] = [f.x, e.clientX].sort((a, b) => a - b).map((x) => Math.min(pic.right, Math.max(pic.left, x)));
        const [y1, y2] = [f.y, e.clientY].sort((a, b) => a - b).map((y) => Math.min(pic.bottom, Math.max(pic.top, y)));
        setBox({ x1, y1, x2, y2 });
      }}
      onPointerCancel={() => { from.current = null; setBox(null); }}
      onPointerUp={(e) => {
        const f = from.current;
        from.current = null;
        setBox(null);
        if (!f) return;
        const dragged = Math.hypot(e.clientX - f.x, e.clientY - f.y) > CLICK;
        take(f.el, f, dragged ? { x: e.clientX, y: e.clientY } : null);
      }}
    >
      {box && off && <div className="point__box" style={{ left: box.x1 - off.left, top: box.y1 - off.top, width: box.x2 - box.x1, height: box.y2 - box.y1 }} />}
      <div className="point__say">
        <span role="status">{said}</span>
        {range && start === null && <button type="button" onClick={() => add(range)}>{range.label}</button>}
        {film && start === null && <button type="button" onClick={now}>This moment</button>}
        {film && <button type="button" onClick={stretch}>{start === null ? "Start of a part" : "End here"}</button>}
        {mode === "pdf" && <button type="button" onClick={page}>This page</button>}
        <button type="button" onClick={() => { setPointing(false); focusBox(); }}>Cancel</button>
      </div>
    </div>
  );
}
