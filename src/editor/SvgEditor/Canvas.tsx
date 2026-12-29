/* ============================================================
   sparkBook · src/editor/SvgEditor/Canvas.tsx
   The drawing, its selection frame, and what the pointer does to it.

   The frame that holds the drawing takes no input. The pointer is
   handled here, in the app's page, and asks the drawing what is under
   it. So keys keep working after a click on a shape, and nothing in a
   file can listen in.
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  FRAME_PAGE, draw, inParentUnits, keyAt, outlineOf, preview, unpreview, type Drawing,
} from "./drawing";
import { useKept } from "@editor/shared/kept";
import { findNode, moveBy, viewBoxOf, type SvgDoc, type SvgNode } from "./model";
import { arrive, settle } from "./motion";

const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
/** The frame is one surface to paint, and those have a size limit. */
const MAX_SIDE = 8192;
/** Room left around a drawing that is fitted. */
const MARGIN = 48;

export interface CanvasView {
  zoom: number;
  fitted: boolean;
  /** False for a drawing too large to show at its own size. */
  hasActualSize: boolean;
  fit: () => void;
  zoomTo: (zoom: number) => void;
  step: (dir: 1 | -1) => void;
  pan: { x: number; y: number };
  /** Move the drawing by hand. */
  panTo: (pan: { x: number; y: number }) => void;
  /** A button has just changed the view, and not the hand or the window.
      Whoever shows the change takes this back. */
  byButton: React.MutableRefObject<boolean>;
  /** For the element the drawing is shown in. */
  paneRef: (el: HTMLElement | null) => void;
}

/** Zoom and pan. The drawing fits its pane until the user picks a size. */
export function useCanvasView(docId: string, doc: SvgDoc | null): CanvasView {
  const { w, h } = viewBoxOf(doc?.attrs ?? {});
  const [picked, setPicked] = useKept<number | null>(docId, "svg-zoom", null);
  const [pan, setPan] = useKept(docId, "svg-pan", { x: 0, y: 0 });
  const byButton = useRef(false);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    if (!pane) return;
    const measure = () => setRoom({ w: pane.clientWidth, h: pane.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    return () => ro.disconnect();
  }, [pane]);

  const limit = Math.min(32, MAX_SIDE / Math.max(w, h));
  const fitting = Math.min((room.w - MARGIN) / w, (room.h - MARGIN) / h);
  // A plan drawn in millimetres can need far less than 5% to fit.
  const least = fitting > 0 ? Math.min(0.05, fitting) : 0.05;
  const clamp = (z: number) => Math.max(least, Math.min(limit, z));
  const zoom = clamp(picked ?? (room.w && room.h ? fitting : 1));

  /** Zoom around a point of the pane, given from its middle. */
  const zoomAround = (to: number, at: { x: number; y: number }) => {
    const next = clamp(to);
    const k = next / zoom;
    setPicked(next);
    setPan({ x: at.x - (at.x - pan.x) * k, y: at.y - (at.y - pan.y) * k });
  };
  const panTo = (to: { x: number; y: number }) => { byButton.current = false; setPan(to); };

  /* React listens for the wheel without the right to stop it, and the
     webview would go on to zoom the whole app. */
  const onWheel = useRef((_e: WheelEvent) => {});
  onWheel.current = (e) => {
    e.preventDefault();
    if (!(e.ctrlKey || e.metaKey)) { panTo({ x: pan.x - e.deltaX, y: pan.y - e.deltaY }); return; }
    const box = pane!.getBoundingClientRect();
    byButton.current = false;
    zoomAround(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), {
      x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2,
    });
  };
  useEffect(() => {
    if (!pane) return;
    const listen = (e: WheelEvent) => flushSync(() => onWheel.current(e));
    pane.addEventListener("wheel", listen, { passive: false });
    return () => pane.removeEventListener("wheel", listen);
  }, [pane]);

  const center = { x: 0, y: 0 };
  return {
    zoom,
    fitted: picked === null,
    hasActualSize: limit >= 1,
    fit: () => { byButton.current = true; setPicked(null); setPan(center); },
    zoomTo: (z) => { byButton.current = true; setPicked(clamp(z)); setPan(center); },
    step: (dir) => {
      byButton.current = true;
      zoomAround(dir > 0
        ? Math.min(zoom * 2.5, ZOOM_STEPS.find((s) => s > zoom + 1e-6) ?? limit)
        : Math.max(zoom / 2.5, [...ZOOM_STEPS].reverse().find((s) => s < zoom - 1e-6) ?? 0), center);
    },
    pan,
    panTo,
    byButton,
    paneRef: setPane,
  };
}

/** A shape on its way to a new place, not yet written to the file. */
export interface Move { key: string; attrs: Record<string, string> }

export function Canvas({ doc, view, drawing, onDrawn, selectedKey, onSelect, move, onMove, onMoved }: {
  doc: SvgDoc;
  view: CanvasView;
  drawing: Drawing | null;
  onDrawn: (drawing: Drawing) => void;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  move: Move | null;
  onMove: (move: Move | null) => void;
  /** Called once, when the shape is let go. */
  onMoved: (node: SvgNode, attrs: Record<string, string>) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<Document | null>(null);
  const [outline, setOutline] = useState<string | null>(null);
  const { w, h } = viewBoxOf(doc.attrs);
  const { zoom, pan } = view;

  useLayoutEffect(() => { if (page) onDrawn(draw(page, doc)); }, [page, doc, onDrawn]);

  useLayoutEffect(() => {
    setOutline(selectedKey && drawing ? outlineOf(drawing.elements.get(selectedKey)) : null);
  }, [drawing, selectedKey, move, zoom]);

  /* A button's zoom moves from what was shown to what is. */
  const canvasRef = useRef<HTMLDivElement>(null);
  const shown = useRef({ zoom, pan });
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { zoom, pan };
    const k = was.zoom / zoom;
    if (view.byButton.current) {
      arrive(canvasRef.current, { scale: String(k), translate: `${was.pan.x - k * pan.x}px ${was.pan.y - k * pan.y}px` });
    }
    view.byButton.current = false;
  }, [zoom, pan, view.byButton]);

  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);

  /** Follow the pointer until it is let go. A cancelled drag never happened. */
  const follow = useCallback((onDrag: (e: PointerEvent) => void, onEnd: (kept: boolean) => void) => {
    stopRef.current?.();
    const end = (kept: boolean) => {
      window.removeEventListener("pointermove", onDrag);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      stopRef.current = null;
      onEnd(kept);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    stopRef.current = cancel;
    window.addEventListener("pointermove", onDrag);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }, []);

  /** The shape under the pointer. */
  const under = (e: React.PointerEvent): string | null => {
    const frame = frameRef.current;
    if (!drawing || !frame) return null;
    const box = frame.getBoundingClientRect();
    return keyAt(drawing, e.clientX - box.left, e.clientY - box.top);
  };
  /** Say what a press would do. */
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.buttons) return;
    const key = under(e);
    e.currentTarget.toggleAttribute("data-over", key !== null && findNode(doc.nodes, key)?.kind !== "foreign");
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !drawing) return;
    settle(canvasRef.current);
    const at = { x: e.clientX, y: e.clientY };
    const key = under(e);
    onSelect(key);
    const node = key && findNode(doc.nodes, key);
    if (!node) {
      const from = { x: at.x - pan.x, y: at.y - pan.y };
      follow((ev) => view.panTo({ x: ev.clientX - from.x, y: ev.clientY - from.y }), () => {});
      return;
    }
    let attrs: Record<string, string> | null = null;
    follow((ev) => {
      const by = inParentUnits(drawing, node, ev.clientX - at.x, ev.clientY - at.y);
      const next = by && moveBy(node, ...by);
      if (attrs) unpreview(drawing, node, Object.keys(attrs));
      if (next) preview(drawing, node, next);
      attrs = next;
      onMove(next && { key: node.key, attrs: next });
    }, (kept) => {
      if (attrs) unpreview(drawing, node, Object.keys(attrs));
      onMove(null);
      if (kept && attrs) onMoved(node, attrs);
    });
  };

  return (
    <div ref={view.paneRef} className="svg-editor__canvas-wrap" onPointerDown={onPointerDown} onPointerMove={onPointerMove}>
      <div ref={canvasRef} className="svg-editor__canvas"
        style={{ width: w * zoom, height: h * zoom, transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        <iframe ref={frameRef} title="Drawing" sandbox="allow-same-origin" srcDoc={FRAME_PAGE} tabIndex={-1}
          onLoad={() => setPage(frameRef.current?.contentDocument ?? null)} />
        <svg className="svg-editor__selection" aria-hidden>
          {outline && <polygon key={selectedKey} points={outline} />}
        </svg>
      </div>
    </div>
  );
}
