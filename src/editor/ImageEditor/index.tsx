/* ============================================================
   sparkBook · src/editor/ImageEditor/index.tsx
   Layered raster editor — the small set of Photoshop that people
   actually reach for.

   Shape of the thing:
   • The document (src/editor/ImageEditor/model.ts) is a stack of
     offscreen canvases. Tools write to exactly one of them, and
     every edit makes a new document (`edit` below).
   • Strokes land on a scratch canvas first and are composited on
     pointer-up. That is what makes brush opacity behave — a single
     stroke crossing itself must not darken.
   • Undo is a document-level snapshot stack owned here, not the
     text store's raw-string history: layers cannot be expressed
     as a string diff.
   • The file only changes when the flattened result is written
     back into `doc.raw` (debounced) and the user saves. A save, an
     unsaved-changes check and leaving the surface do not wait for
     the debounce.
   • `doc.raw` always holds the type its file name says. Edits to a
     type the canvas cannot write stay in the layers (session.ts)
     until they are saved under another name.
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { Popover, PopoverContent, PopoverTrigger } from "@ui/Popover";
import { imageMime, extname } from "@bridge/commands";
import { base64ToObjectUrl, loadImage, formatBytes, base64ByteLength } from "@lib/binary";
import {
  BLEND_MODES, NEUTRAL_ADJUSTMENTS,
  adjusted, clipTo, compose, cloneLayer, createLayer, cropDoc, ctx2d, flipDoc,
  floodFill, isNeutral, layerFromImage, makeCanvas, mergeDown, paintOn, parseColor,
  pickColor, pixelsIn, remember, resizeDoc, rotateDoc,
  type Adjustments, type BlendMode, type ImageDoc, type Layer, type Rect,
} from "./model";
import { FORMATS, canEncode, renamedFor, typeLabel, writableMime } from "./output";
import {
  commitEdits, flushEdits, looksLike, markEdited, queueCommit, sessionFor, startSession, type ImageSession,
} from "./session";
import { ColorField } from "../SvgEditor/ColorField";
import { NumberField } from "../SvgEditor/NumberField";
import { arrive, refuse, useGlide } from "../SvgEditor/motion";
import { useRoom } from "../SvgEditor/room";
import { takesText, undoWay, undoesItself } from "../SvgEditor/undoKeys";
import "./ImageEditor.css";
import "../editor.css";

type Tool =
  | "move" | "select" | "brush" | "eraser" | "bucket"
  | "rect" | "ellipse" | "line" | "text" | "eyedropper" | "crop";

const TOOLS: Array<{ id: Tool; label: string; icon: string; key: string }> = [
  { id: "move",       label: "Move layer",  icon: "tool-move",       key: "V" },
  { id: "select",     label: "Rectangular select", icon: "tool-select", key: "M" },
  { id: "brush",      label: "Brush",       icon: "tool-brush",      key: "B" },
  { id: "eraser",     label: "Eraser",      icon: "tool-eraser",     key: "E" },
  { id: "bucket",     label: "Paint bucket", icon: "tool-bucket",    key: "G" },
  { id: "rect",       label: "Rectangle",   icon: "tool-rect",       key: "U" },
  { id: "ellipse",    label: "Ellipse",     icon: "tool-ellipse",    key: "O" },
  { id: "line",       label: "Line",        icon: "tool-line",       key: "L" },
  { id: "text",       label: "Text",        icon: "tool-text",       key: "T" },
  { id: "eyedropper", label: "Eyedropper",  icon: "tool-eyedropper", key: "I" },
  { id: "crop",       label: "Crop",        icon: "tool-crop",       key: "C" },
];

const FONTS = [
  "Inter, system-ui, sans-serif",
  "Georgia, serif",
  "JetBrains Mono, ui-monospace, monospace",
  "Impact, Haettenschweiler, sans-serif",
  "Comic Sans MS, cursive",
];

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 32;

/** How many pixels an adjustment is worked out on while its slider moves. A
    larger picture is shown coarser until it rests. */
const PREVIEW_PIXELS = 1_500_000;

interface Bounds { left: number; top: number; right: number; bottom: number }
const nowhere = (): Bounds => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });

/** What the pointer has done since it went down. The layer is drawn on when
    it comes up. */
interface Stroke {
  tool: Tool;
  start: { x: number; y: number };
  last: { x: number; y: number };
  color: string;
  /** 0..1, for the stroke as a whole. */
  opacity: number;
  /** How far the edge fades, in pixels. */
  blur: number;
  /** Where it has been, with its width. */
  reach: Bounds;
  /** The same since it was last shown. Null when all is still to be shown:
      drawing a whole photo takes longer than a frame. */
  fresh: Bounds | null;
  /** The selection it may not leave. */
  within: Rect | null;
}

export function ImageEditor({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const setMode = useDocs((s) => s.setMode);

  /* ---------- Document ---------- */
  const [image, setImage] = useState<ImageDoc | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  /* ---------- View ---------- */
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);

  /* ---------- Tools ---------- */
  const [tool, setTool] = useState<Tool>("brush");
  const [color, setColor] = useState("#1f5ed0");
  const [altColor, setAltColor] = useState("#ffffff");
  const [brushSize, setBrushSize] = useState(24);
  const [hardness, setHardness] = useState(80);      // %
  const [brushOpacity, setBrushOpacity] = useState(100); // %
  const [tolerance, setTolerance] = useState(24);
  const [shapeFilled, setShapeFilled] = useState(true);
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [textValue, setTextValue] = useState("Double-click to edit");
  const [fontSize, setFontSize] = useState(48);
  const [fontFamily, setFontFamily] = useState(FONTS[0]);
  const [fontBold, setFontBold] = useState(false);
  const [fontItalic, setFontItalic] = useState(false);

  const [selection, setSelection] = useState<Rect | null>(null);
  const [cropRect, setCropRect] = useState<Rect | null>(null);

  /* ---------- Adjustments (live preview on the active layer) ---------- */
  const [adjust, setAdjust] = useState<Adjustments>(NEUTRAL_ADJUSTMENTS);
  /** The adjustments once their slider has come to rest. */
  const [rested, setRested] = useState(adjust);
  useEffect(() => {
    const t = setTimeout(() => setRested(adjust), 200);
    return () => clearTimeout(t);
  }, [adjust]);

  /* ---------- Output ---------- */
  const fileName = doc?.path ?? doc?.name ?? "";
  /** The type this document is saved as, or null when it cannot be. */
  const fileMime = useMemo(() => writableMime(fileName), [fileName]);
  /** The type picked in the bar. Only a Save As can act on another one. */
  const [format, setFormat] = useState(fileMime ?? "image/png");
  useEffect(() => { setFormat(fileMime ?? "image/png"); }, [fileName, fileMime]);
  const formats = useMemo(() => FORMATS.filter((f) => canEncode(f.mime)), []);
  const [quality, setQuality] = useState(92);

  /* ---------- Resize dialog state ---------- */
  const [resizeW, setResizeW] = useState(0);
  const [resizeH, setResizeH] = useState(0);
  const [keepAspect, setKeepAspect] = useState(true);
  const [showResize, setShowResize] = useState(false);

  /* ---------- History ---------- */
  const sessionRef = useRef<ImageSession | null>(null);
  const [historyDepth, setHistoryDepth] = useState({ past: 0, future: 0 });

  /* ---------- Refs ---------- */
  const viewRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  /** The stroke alone, and the layer it is drawn on with the stroke on it. */
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const inHandRef = useRef<HTMLCanvasElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  // The option bar runs out of room first: the text tool, with a selection.
  const room = useRoom(rootRef, 1000, 560);
  const strokeRef = useRef<Stroke | null>(null);
  const imageRef = useRef<ImageDoc | null>(null);
  imageRef.current = image;

  const activeLayer = image?.layers.find((l) => l.id === activeId) ?? null;
  const layersRef = useRef<HTMLUListElement>(null);
  useGlide(layersRef, image?.layers.map((l) => l.id).join(" ") ?? "");

  /* Hand the layers to the document (session.ts). */
  const scheduleSync = useCallback(() => queueCommit(docId), [docId]);
  useEffect(() => () => flushEdits(docId), [docId]);

  /* ==============================================================
     Load
     ============================================================== */
  /* Before the load below, which may replace the session. */
  useEffect(() => {
    if (sessionRef.current) Object.assign(sessionRef.current, { activeId, selection });
  }, [activeId, selection]);

  const raw = doc?.raw;
  const dirty = doc?.dirty;
  useEffect(() => {
    const now = useDocs.getState().docs[docId]?.raw;
    if (now === undefined) return;
    const show = (session: ImageSession) => {
      sessionRef.current = session;
      imageRef.current = session.image;
      setImage(session.image);
      setActiveId(session.activeId);
      setSelection(session.selection);
      setQuality(session.quality);
      setHistoryDepth({ past: session.past.length, future: session.future.length });
    };
    const kept = sessionFor(docId, now);
    if (kept) {
      if (kept !== sessionRef.current || kept.image !== imageRef.current) show(kept);
      return;
    }
    setLoadError(null);
    if (!now) {
      // A brand-new image buffer: start on a blank 1280×800 canvas.
      const blank: ImageDoc = { width: 1280, height: 800, layers: [] };
      const bg = createLayer(blank.width, blank.height, "Background");
      const c = ctx2d(bg.canvas);
      c.fillStyle = "#ffffff";
      c.fillRect(0, 0, blank.width, blank.height);
      blank.layers.push(bg);
      show(startSession(docId, blank, now, fileName));
      // A blank buffer has no bytes yet. Encode it now, or an immediate
      // Ctrl+S before the first brush stroke would write a zero-byte file.
      commitEdits(docId);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    (async () => {
      try {
        url = base64ToObjectUrl(now, imageMime(fileName));
        const img = await loadImage(url);
        if (cancelled) return;
        const w = img.naturalWidth || 1;
        const h = img.naturalHeight || 1;
        show(startSession(docId, { width: w, height: h, layers: [layerFromImage(img, w, h, "Background")] }, now, fileName));
      } catch {
        if (!cancelled) setLoadError(imageMime(fileName) === "image/avif"
          ? "This picture is an AVIF, which the web engine on this computer may not be able to show."
          : "These bytes could not be decoded as an image.");
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    // `raw` changes with every commit too, which `sessionFor` tells apart.
    // A revert of edits that `raw` never held only shows in `dirty`.
    // The name only labels the bytes; a rename is no reason to read them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, raw, dirty]);

  /* Keep the resize fields in step with the canvas. Only the dimensions
     matter here; depending on `image` itself would re-run on every stroke. */
  useEffect(() => {
    const cur = imageRef.current;
    if (!cur) return;
    setResizeW(cur.width);
    setResizeH(cur.height);
  }, [image?.width, image?.height]);

  /* ==============================================================
     History
     ============================================================== */
  /** Put a picture on screen and in the session. */
  const put = useCallback((next: ImageDoc, active: string | null) => {
    const session = sessionRef.current;
    if (!session) return;
    session.image = next;
    session.activeId = active;
    imageRef.current = next;
    setImage(next);
    setActiveId(active);
    setHistoryDepth({ past: session.past.length, future: session.future.length });
    scheduleSync();
  }, [scheduleSync]);

  /** The one way the picture changes: `change` gives the new one, or the one
      it got when there is nothing to do, which is then nothing to undo. A
      change made little by little has the same `run` all along, and is one
      step in all. */
  const edit = useCallback((change: (cur: ImageDoc) => ImageDoc, opts: { active?: string; run?: string } = {}) => {
    const session = sessionRef.current;
    const next = session && change(session.image);
    if (!session || !next || next === session.image) return;
    if (!opts.run || opts.run !== session.run) {
      session.past = remember(session.past, { image: session.image, activeId: session.activeId });
    }
    session.run = opts.run;
    session.future = [];
    put(next, opts.active ?? session.activeId);
  }, [put]);

  const step = useCallback((from: "past" | "future", to: "past" | "future") => {
    const session = sessionRef.current;
    const target = session?.[from].at(-1);
    // Not under the brush: the stroke would land on another picture.
    if (!session || !target || strokeRef.current) return;
    session[from] = session[from].slice(0, -1);
    session[to] = [...session[to], { image: session.image, activeId: session.activeId }];
    session.run = undefined;
    put(target.image, target.activeId);
  }, [put]);
  const undo = useCallback(() => step("past", "future"), [step]);
  const redo = useCallback(() => step("future", "past"), [step]);

  /* The menu and palette route Undo/Redo here rather than to the text
     store, whose raw-string history cannot express a layer stack. */
  useEffect(() => {
    const onUndo = (e: Event) => {
      if ((e as CustomEvent<{ docId?: string }>).detail?.docId === docId) undo();
    };
    const onRedo = (e: Event) => {
      if ((e as CustomEvent<{ docId?: string }>).detail?.docId === docId) redo();
    };
    window.addEventListener("spark:surface:undo", onUndo);
    window.addEventListener("spark:surface:redo", onRedo);
    return () => {
      window.removeEventListener("spark:surface:undo", onUndo);
      window.removeEventListener("spark:surface:redo", onRedo);
    };
  }, [docId, undo, redo]);

  /* ==============================================================
     Rendering
     ============================================================== */
  const paint = useCallback(() => {
    const view = viewRef.current;
    if (!view || !image) return;
    let shown = activeLayer?.canvas;
    let only: Rect | undefined;
    let scale = 1;
    const stroke = strokeRef.current;
    if (activeLayer && stroke && inHandRef.current) {
      const { fresh, blur } = stroke;
      if (fresh && stroke.tool !== "move" && isNeutral(adjust)) {
        const edge = 3 * blur + 2;
        only = pixelsIn(image, {
          x: fresh.left - edge, y: fresh.top - edge,
          w: fresh.right - fresh.left + 2 * edge, h: fresh.bottom - fresh.top + 2 * edge,
        }) ?? { x: 0, y: 0, w: 0, h: 0 };
      }
      stroke.fresh = nowhere();
      shown = inHandRef.current;
      const c = ctx2d(shown);
      c.save();
      if (only) clipTo(c, only);
      c.clearRect(0, 0, image.width, image.height);
      lay(c, activeLayer.canvas, stroke, scratchRef.current, only);
      c.restore();
    }
    if (shown && !isNeutral(adjust)) {
      const coarse = Math.sqrt(PREVIEW_PIXELS / (image.width * image.height));
      // At rest it has as many as the screen can show. All of a photo takes seconds.
      scale = Math.min(1, adjust === rested ? Math.max(coarse, zoom * window.devicePixelRatio) : coarse);
      shown = adjusted(shown, adjust, scale);
    }
    compose(image, view, activeLayer && shown ? { layerId: activeLayer.id, canvas: shown } : null, only, scale);
  }, [image, activeLayer, adjust, rested, zoom]);

  const paintRef = useRef(paint);
  paintRef.current = paint;
  const frameRef = useRef(0);
  /** Once per frame, however fast a stroke or a slider moves. */
  const paintSoon = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => paintRef.current());
  }, []);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  /* A new size has just cleared the canvas, so not a frame later. */
  useLayoutEffect(() => {
    if (strokeRef.current) strokeRef.current.fresh = null;
    paintRef.current();
  }, [image, activeLayer]);
  useEffect(paintSoon, [paintSoon, adjust, rested]);
  useEffect(() => { if (!isNeutral(adjust)) paintSoon(); }, [paintSoon, adjust, zoom]);

  /* ---------- Fit ---------- */
  const computeFit = useCallback(() => {
    const wrap = stageWrapRef.current;
    if (!wrap || !image) return 1;
    const pad = 48;
    const sx = (wrap.clientWidth - pad) / image.width;
    const sy = (wrap.clientHeight - pad) / image.height;
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.min(sx, sy, 1)));
  }, [image]);

  useEffect(() => {
    const wrap = stageWrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => { if (fit) setZoom(computeFit()); });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [fit, computeFit]);

  useLayoutEffect(() => { if (fit) setZoom(computeFit()); }, [fit, computeFit, image?.width, image?.height]);

  /** What to keep in place when the zoom changes: a point of the picture, and
      where on screen it is. `rest` is where the pane was left with it. */
  const holdRef = useRef<{ x: number; y: number; left: number; top: number; rest?: string } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const restOf = (wrap: HTMLElement) => `${wrap.scrollLeft} ${wrap.scrollTop} ${zoomRef.current}`;
  /** Where what a button did to the view starts from, until it is on screen. */
  const fromRef = useRef<Keyframe | null>(null);
  /** Zoom to `next` around a point on screen, or the middle of the pane. */
  const zoomTo = useCallback((next: (z: number) => number, at?: { x: number; y: number }) => {
    const pane = stageWrapRef.current;
    // Where it is going, if it is still on the way.
    overlayRef.current?.parentElement?.getAnimations?.().forEach((a) => a.finish());
    const stage = overlayRef.current?.getBoundingClientRect();
    if (!at) fromRef.current = {};
    if (pane && stage?.width) {
      const wrap = pane.getBoundingClientRect();
      const left = at?.x ?? wrap.left + wrap.width / 2, top = at?.y ?? wrap.top + wrap.height / 2;
      const held = holdRef.current;
      // A picture smaller than the pane sits in its middle, whatever is held.
      // Still held from there on, the point comes back once there is room.
      if (held?.rest !== restOf(pane) || held.left !== left || held.top !== top) {
        holdRef.current = { x: (left - stage.left) / stage.width, y: (top - stage.top) / stage.height, left, top };
      }
    }
    setFit(false);
    setZoom((z) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next(z))));
  }, []);
  useLayoutEffect(() => {
    const hold = holdRef.current;
    const wrap = stageWrapRef.current;
    const stage = overlayRef.current?.getBoundingClientRect();
    if (!hold || !wrap || !stage) return;
    wrap.scrollLeft += stage.left + hold.x * stage.width - hold.left;
    wrap.scrollTop += stage.top + hold.y * stage.height - hold.top;
    hold.rest = restOf(wrap);
  }, [zoom]);
  const drawnZoom = useRef(zoom);
  useLayoutEffect(() => {
    const from = fromRef.current;
    // A turned picture is fitted before it is shown.
    if (from && fit && zoom !== computeFit()) return;
    fromRef.current = null;
    const stage = overlayRef.current?.parentElement;
    const hold = holdRef.current;
    if (from && stage) {
      // A zoom is around the point that stays where it is, a turn in place.
      const zooms = Object.keys(from).length === 0;
      stage.style.transformOrigin = hold && zooms && !fit ? `${hold.x * 100}% ${hold.y * 100}%` : "";
      arrive(stage, { scale: String(drawnZoom.current / zoom), ...from });
    }
    drawnZoom.current = zoom;
  }, [zoom, image, fit, computeFit]);

  /* React listens for the wheel without the right to stop it, and the pane
     would scroll as well as zoom. */
  useEffect(() => {
    const wrap = stageWrapRef.current;
    if (!wrap) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomTo((z) => z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), { x: e.clientX, y: e.clientY });
    };
    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [zoomTo, loadError]);

  /* ==============================================================
     Pointer → document coordinates
     ============================================================== */
  const toDoc = useCallback((e: React.PointerEvent | React.MouseEvent) => {
    const r = overlayRef.current?.getBoundingClientRect();
    const cur = imageRef.current;
    if (!r || !cur) return { x: 0, y: 0 };
    // By its size on screen, which is not that of `zoom` until it gets there.
    const unit = r.width ? cur.width / r.width : 1 / zoom;
    return { x: (e.clientX - r.left) * unit, y: (e.clientY - r.top) * unit };
  }, [zoom]);

  /** The pixels of `cur` that tools may touch: the selection, or all. */
  const reachable = useCallback((cur: ImageDoc): Rect | null => (
    pixelsIn(cur, selection ?? { x: 0, y: 0, w: cur.width, h: cur.height })
  ), [selection]);

  /** The layer in use, if it may be drawn on. Its lock says so if not. */
  const drawable = useCallback((): Layer | null => {
    if (!activeLayer?.locked) return activeLayer;
    refuse(rootRef.current?.querySelector(".imged__layer.is-active [data-lock]") ?? null);
    return null;
  }, [activeLayer]);

  const ready = (ref: React.MutableRefObject<HTMLCanvasElement | null>, w: number, h: number) => {
    if (ref.current?.width !== w || ref.current.height !== h) ref.current = makeCanvas(w, h);
    ctx2d(ref.current).clearRect(0, 0, w, h);
    return ref.current;
  };

  /* ==============================================================
     Tool handlers
     ============================================================== */
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (!image || e.button !== 0) return;
    const p = toDoc(e);
    const paintIn = e.altKey ? altColor : color;

    if (tool === "eyedropper") {
      const view = viewRef.current;
      const hex = view ? pickColor(view, p.x * view.width / image.width, p.y * view.height / image.height) : null;
      if (hex) {
        (e.altKey ? setAltColor : setColor)(hex);
        const swatches = rootRef.current?.querySelectorAll(".imged__optionbar .colorfield input[type=color]");
        arrive(swatches?.[e.altKey ? 1 : 0] ?? null, { scale: "1.3" });
      }
      return;
    }

    const stroke: Stroke = {
      tool, start: p, last: p, within: null,
      color: tool === "eraser" ? "#000000" : paintIn,
      opacity: 1, blur: 0,
      reach: nowhere(), fresh: null,
    };
    if (tool === "select" || tool === "crop") {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      strokeRef.current = stroke;
      (tool === "select" ? setSelection : setCropRect)({ x: p.x, y: p.y, w: 0, h: 0 });
      return;
    }

    const layer = drawable();
    if (!layer) return;

    if (tool === "text") {
      edit((cur) => paintOn(cur, layer.id, (c) => {
        const r = reachable(cur);
        if (r) clipTo(c, r);
        c.fillStyle = color;
        c.textBaseline = "alphabetic";
        c.font = `${fontItalic ? "italic " : ""}${fontBold ? "700 " : "400 "}${fontSize}px ${fontFamily}`;
        c.fillText(textValue, p.x, p.y);
      }));
      return;
    }

    if (tool === "bucket") {
      edit((cur) => {
        const r = reachable(cur);
        if (!r) return cur;
        const data = ctx2d(layer.canvas).getImageData(r.x, r.y, r.w, r.h);
        if (!floodFill(data, p.x - r.x, p.y - r.y, parseColor(paintIn), tolerance)) return cur;
        return paintOn(cur, layer.id, (c) => c.putImageData(data, r.x, r.y));
      });
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
    ready(inHandRef, image.width, image.height);
    const scratch = ready(scratchRef, image.width, image.height);
    strokeRef.current = stroke;
    if (tool === "move") return;
    stroke.within = selection && reachable(image);

    if (tool === "brush" || tool === "eraser") {
      stroke.opacity = brushOpacity / 100;
      stroke.blur = softness(hardness, brushSize);
      stretch(stroke, p, brushSize / 2);
      const c = ctx2d(scratch);
      c.fillStyle = stroke.color;
      c.beginPath();
      c.arc(p.x, p.y, brushSize / 2, 0, Math.PI * 2);
      c.fill();
      markEdited(docId);
      paintSoon();
    }
  }, [
    image, tool, toDoc, color, altColor, brushSize, brushOpacity, hardness, tolerance, selection,
    textValue, fontSize, fontFamily, fontBold, fontItalic,
    drawable, reachable, edit, paintSoon, docId,
  ]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const p = toDoc(e);
    setPointerPos(p);
    const s = strokeRef.current;
    if (!s || !image) return;
    const drawn = { x: s.start.x, y: s.start.y, w: p.x - s.start.x, h: p.y - s.start.y };

    if (s.tool === "select" || s.tool === "crop") {
      const r = pixelsIn(image, drawn) ?? { x: s.start.x, y: s.start.y, w: 0, h: 0 };
      (s.tool === "select" ? setSelection : setCropRect)(r);
      return;
    }

    const scratch = scratchRef.current;
    if (!scratch) return;
    const c = ctx2d(scratch);
    // Shift constrains to 0/45/90°, the way every editor does it.
    const end = s.tool === "line" && e.shiftKey ? constrain(s.start, p) : p;

    if (s.tool === "brush" || s.tool === "eraser") {
      c.strokeStyle = s.color;
      c.lineWidth = brushSize;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.beginPath();
      c.moveTo(s.last.x, s.last.y);
      c.lineTo(p.x, p.y);
      c.stroke();
      stretch(s, s.last, brushSize / 2);
      stretch(s, p, brushSize / 2);
    } else if (s.tool !== "move") {
      c.clearRect(0, 0, scratch.width, scratch.height);
      // Where it was as well, to take it away there.
      for (const at of [s.start, s.last, end]) stretch(s, at, strokeWidth + 1);
      c.fillStyle = s.color;
      c.strokeStyle = altColor;
      c.lineWidth = strokeWidth;
      c.lineCap = "round";
      const x = Math.min(s.start.x, p.x), y = Math.min(s.start.y, p.y);
      const w = Math.abs(drawn.w), h = Math.abs(drawn.h);
      if (s.tool === "rect") {
        if (shapeFilled) c.fillRect(x, y, w, h);
        if (strokeWidth > 0) c.strokeRect(x, y, w, h);
      } else if (s.tool === "ellipse") {
        c.beginPath();
        c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (shapeFilled) c.fill();
        if (strokeWidth > 0) c.stroke();
      } else {
        c.strokeStyle = s.color;
        c.lineWidth = Math.max(1, strokeWidth);
        c.beginPath();
        c.moveTo(s.start.x, s.start.y);
        c.lineTo(end.x, end.y);
        c.stroke();
      }
    }
    s.last = end;
    paintSoon();
  }, [image, toDoc, altColor, brushSize, strokeWidth, shapeFilled, paintSoon]);

  const onPointerUp = useCallback(() => {
    const s = strokeRef.current;
    strokeRef.current = null;
    if (!s) return;
    // A click clears the marquee.
    const kept = (cur: Rect | null) => (cur && cur.w >= 2 && cur.h >= 2 ? cur : null);
    if (s.tool === "select") { setSelection(kept); return; }
    if (s.tool === "crop") { setCropRect(kept); return; }

    const byHand = s.tool === "brush" || s.tool === "eraser";
    const scratch = scratchRef.current;
    // A click with any other tool leaves nothing. It can report a move of nothing.
    if (!activeId || !scratch || (!byHand && s.last.x === s.start.x && s.last.y === s.start.y)) return;
    edit((cur) => paintOn(cur, activeId, (c) => {
      if (s.tool !== "move") { leave(c, s, scratch); return; }
      const layer = cur.layers.find((l) => l.id === activeId);
      c.clearRect(0, 0, cur.width, cur.height);
      if (layer) lay(c, layer.canvas, s, null);
    }));
  }, [activeId, edit]);

  /* ==============================================================
     Layer operations
     ============================================================== */
  const addLayer = useCallback(() => {
    const cur = imageRef.current;
    if (!cur) return;
    const l = createLayer(cur.width, cur.height, `Layer ${cur.layers.length + 1}`);
    edit((doc) => ({ ...doc, layers: [...doc.layers, l] }), { active: l.id });
  }, [edit]);

  const duplicateLayer = useCallback(() => {
    if (!activeLayer) return;
    const copy = cloneLayer(activeLayer);
    edit((cur) => ({ ...cur, layers: cur.layers.flatMap((l) => (l === activeLayer ? [l, copy] : [l])) }), { active: copy.id });
  }, [edit, activeLayer]);

  const deleteLayer = useCallback(() => {
    const layers = imageRef.current?.layers ?? [];
    const idx = layers.findIndex((l) => l.id === activeId);
    if (idx < 0 || layers.length <= 1) return;
    const left = layers.filter((l) => l.id !== activeId);
    edit((cur) => ({ ...cur, layers: left }), { active: left[Math.min(idx, left.length - 1)].id });
  }, [edit, activeId]);

  const moveLayer = useCallback((dir: 1 | -1) => edit((cur) => {
    const idx = cur.layers.findIndex((l) => l.id === activeId);
    const next = idx + dir;
    if (idx < 0 || next < 0 || next >= cur.layers.length) return cur;
    const layers = cur.layers.slice();
    [layers[idx], layers[next]] = [layers[next], layers[idx]];
    return { ...cur, layers };
  }), [edit, activeId]);

  const mergeLayerDown = useCallback(() => {
    const layers = imageRef.current?.layers ?? [];
    const under = layers[layers.findIndex((l) => l.id === activeId) - 1];
    if (activeId && under) edit((cur) => mergeDown(cur, activeId) ?? cur, { active: under.id });
  }, [edit, activeId]);

  /** Change how a layer is shown. `run` is for a slider. */
  const patchLayer = useCallback((id: string, patch: Partial<Pick<Layer, "visible" | "opacity" | "blend">>, run?: string) => {
    edit((cur) => ({ ...cur, layers: cur.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }), { run });
  }, [edit]);

  /** Change what only this editor knows of a layer. The file has no place
      for it, so there is nothing to save, nor a step to undo. */
  const labelLayer = useCallback((id: string, patch: Partial<Pick<Layer, "name" | "locked">>) => {
    const session = sessionRef.current;
    if (!session) return;
    const label = (image: ImageDoc) => {
      const next = { ...image, layers: image.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) };
      looksLike(next, image);
      return next;
    };
    // In the history as well, or undoing a stroke would take the name back.
    for (const way of ["past", "future"] as const) {
      session[way] = session[way].map((s) => ({ ...s, image: label(s.image) }));
    }
    session.image = label(session.image);
    imageRef.current = session.image;
    setImage(session.image);
  }, []);

  /* ==============================================================
     Selection / transform actions
     ============================================================== */
  const onRegion = useCallback((paint: (c: CanvasRenderingContext2D, r: Rect) => void) => {
    const layer = drawable();
    if (!layer) return;
    edit((cur) => {
      const r = reachable(cur);
      return r ? paintOn(cur, layer.id, (c) => paint(c, r)) : cur;
    });
  }, [drawable, edit, reachable]);
  const fillSelection = useCallback((color: string) => onRegion((c, r) => {
    c.fillStyle = color;
    c.fillRect(r.x, r.y, r.w, r.h);
  }), [onRegion]);
  const clearSelection = useCallback(() => onRegion((c, r) => c.clearRect(r.x, r.y, r.w, r.h)), [onRegion]);

  const dropMarks = useCallback(() => { setSelection(null); setCropRect(null); }, []);
  const applyCrop = useCallback(() => {
    const r = cropRect ?? selection;
    if (!r) return;
    edit((cur) => cropDoc(cur, r));
    dropMarks();
  }, [cropRect, selection, edit, dropMarks]);

  const applyRotate = useCallback((dir: 1 | -1) => {
    edit((cur) => rotateDoc(cur, dir));
    fromRef.current = { rotate: `${dir * -90}deg` };
    dropMarks();
  }, [edit, dropMarks]);

  const applyFlip = useCallback((axis: "x" | "y") => {
    edit((cur) => flipDoc(cur, axis));
    fromRef.current = { scale: axis === "x" ? "-1 1" : "1 -1" };
  }, [edit]);

  const applyResize = useCallback(() => {
    edit((cur) => (cur.width === resizeW && cur.height === resizeH ? cur : resizeDoc(cur, resizeW, resizeH)));
    dropMarks();
    setShowResize(false);
  }, [edit, dropMarks, resizeW, resizeH]);

  const bakeAdjustments = useCallback(() => {
    if (isNeutral(adjust)) return;
    const layer = drawable();
    if (!layer) return;
    edit((cur) => ({
      ...cur, layers: cur.layers.map((l) => (l.id === layer.id ? { ...l, canvas: adjusted(l.canvas, adjust) } : l)),
    }));
    setAdjust(NEUTRAL_ADJUSTMENTS);
  }, [adjust, drawable, edit]);

  /* ==============================================================
     Keyboard
     ============================================================== */
  const pickTool = useCallback((next: Tool) => {
    setTool(next);
    // The buttons that apply or drop it go with the tool.
    if (next !== "crop") setCropRect(null);
  }, []);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const way = undoWay(e);
    if (way && !undoesItself(e.target)) {
      e.preventDefault();
      if (way === "undo") undo(); else redo();
      return;
    }
    if (takesText(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === "d" || e.key === "D")) { e.preventDefault(); setSelection(null); return; }
    if (mod) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); clearSelection(); return; }
    if (e.key === "Escape") { dropMarks(); return; }
    if (e.key === "Enter" && cropRect && !(e.target as Element).closest("button")) { e.preventDefault(); applyCrop(); return; }
    if (e.key === "[") { e.preventDefault(); setBrushSize((s) => Math.max(1, Math.round(s * 0.8))); return; }
    if (e.key === "]") { e.preventDefault(); setBrushSize((s) => Math.min(600, Math.round(s * 1.25) + 1)); return; }
    if (e.key === "x" || e.key === "X") {
      e.preventDefault();
      setColor(altColor); setAltColor(color);
      return;
    }
    const hit = TOOLS.find((t) => t.key === e.key.toUpperCase());
    if (hit) { e.preventDefault(); pickTool(hit.id); }
  }, [undo, redo, clearSelection, applyCrop, dropMarks, cropRect, pickTool, altColor, color]);

  if (!doc) return null;

  if (loadError) {
    return (
      <div className="imged imged--error">
        <Icon name="alert" size={24} />
        <p>{loadError}</p>
        <Button size="sm" onClick={() => setMode(docId, "image")}>Back to viewer</Button>
      </div>
    );
  }

  const bytes = base64ByteLength(doc.raw);
  const fmt = FORMATS.find((f) => f.mime === format) ?? FORMATS[0];
  const shortName = doc.name;
  const copyName = renamedFor(fileName, format);

  const selectionActions = (
    <div className="imged__group">
      <Button size="sm" variant="ghost" onClick={() => fillSelection(color)} disabled={!selection}>Fill</Button>
      <Button size="sm" variant="ghost" onClick={clearSelection} disabled={!selection}>Erase</Button>
      <Button size="sm" variant="ghost" onClick={applyCrop} disabled={!selection}>Crop to selection</Button>
      <Button size="sm" variant="ghost" onClick={() => setSelection(null)} disabled={!selection}>Deselect</Button>
    </div>
  );

  const canvasActions = (
    <div className="imged__group">
      <Button size="sm" variant="ghost" icon="reset" aria-label="Rotate left"
        title="Rotate canvas left" onClick={() => applyRotate(-1)} />
      <Button size="sm" variant="ghost" icon="refresh" aria-label="Rotate right"
        title="Rotate canvas right" onClick={() => applyRotate(1)} />
      <Button size="sm" variant="ghost" icon="flip-h" aria-label="Flip horizontal"
        title="Flip canvas horizontally" onClick={() => applyFlip("x")} />
      <Button size="sm" variant="ghost" icon="flip-v" aria-label="Flip vertical"
        title="Flip canvas vertically" onClick={() => applyFlip("y")} />
      <Button size="sm" variant={showResize ? "secondary" : "ghost"}
        onClick={() => setShowResize((v) => !v)}>Resize…</Button>
    </div>
  );

  return (
    <div ref={rootRef} className="imged" data-room={room} data-takes-keys tabIndex={0} onKeyDown={onKeyDown}>
      {/* ---------- Top bar ---------- */}
      <div className="imged__topbar">
        <div className="imged__group">
          <Button size="sm" variant="ghost" icon="undo" aria-label="Undo"
            title="Undo (Ctrl+Z)" disabled={historyDepth.past === 0} onClick={undo} />
          <Button size="sm" variant="ghost" icon="redo" aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)" disabled={historyDepth.future === 0} onClick={redo} />
        </div>

        <div className="imged__sep" aria-hidden />

        <div className="imged__group">
          <Button size="sm" variant="ghost" icon="minus" aria-label="Zoom out"
            onClick={() => zoomTo((z) => z / 1.25)} />
          <span className="imged__zoom">{Math.round(zoom * 100)}%</span>
          <Button size="sm" variant="ghost" icon="plus" aria-label="Zoom in"
            onClick={() => zoomTo((z) => z * 1.25)} />
          <Button size="sm" variant={fit ? "secondary" : "ghost"} onClick={() => { fromRef.current = {}; setFit(true); }}>Fit</Button>
          <Button size="sm" variant={!fit && zoom === 1 ? "secondary" : "ghost"}
            onClick={() => zoomTo(() => 1)}>1:1</Button>
        </div>

        <div className="imged__sep" aria-hidden />

        {room === "wide" ? canvasActions : (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" icon="sliders" aria-label="Canvas"
                title="Rotate, flip or resize the canvas">{room === "narrow" && "Canvas"}</Button>
            </PopoverTrigger>
            <PopoverContent>{canvasActions}</PopoverContent>
          </Popover>
        )}

        <div className="imged__spacer" aria-hidden />

        <div className="imged__group">
          <label className="imged__field">
            <span>Format</span>
            <select aria-label="Format" value={format} onChange={(e) => setFormat(e.target.value)}>
              {formats.map((f) => <option key={f.mime} value={f.mime}>{f.label}</option>)}
            </select>
          </label>
          {fmt.lossy && (
            <label className="imged__field">
              <span>Quality</span>
              <input type="range" aria-label="Quality" min={10} max={100} value={quality}
                onChange={(e) => {
                  const next = +e.target.value;
                  setQuality(next);
                  if (sessionRef.current) sessionRef.current.quality = next;
                  // Re-encode so the file matches the bar.
                  if (format === fileMime) scheduleSync();
                }} />
              <b>{quality}</b>
            </label>
          )}
        </div>
      </div>

      {format !== fileMime && (
        <div className="imged__notice" role="status">
          <Icon name="alert" size={14} />
          <span>
            {fileMime
              ? `${shortName} is a ${typeLabel(fileName)} file and stays one when you save. Save a copy to get a ${fmt.label}.`
              : `This editor cannot write ${typeLabel(fileName)} files, so edits are not saved to ${shortName}. Save them under a new name to keep them.`}
          </span>
          <Button size="sm" variant="secondary" onClick={() => window.dispatchEvent(
            new CustomEvent("spark:saveas:open", { detail: { docId, suggestedName: copyName } }),
          )}>Save as {copyName}…</Button>
        </div>
      )}

      {showResize && image && (
        <div className="imged__resizebar">
          <label className="imged__field">
            <span>Width</span>
            <NumberField min={1} max={8192} value={resizeW}
              onChange={(w) => {
                setResizeW(w);
                if (keepAspect) setResizeH(Math.max(1, Math.round((w * image.height) / image.width)));
              }} />
          </label>
          <label className="imged__field">
            <span>Height</span>
            <NumberField min={1} max={8192} value={resizeH}
              onChange={(h) => {
                setResizeH(h);
                if (keepAspect) setResizeW(Math.max(1, Math.round((h * image.width) / image.height)));
              }} />
          </label>
          <label className="imged__check">
            <input type="checkbox" checked={keepAspect} onChange={(e) => setKeepAspect(e.target.checked)} />
            <span>Lock aspect</span>
          </label>
          <Button size="sm" variant="primary" onClick={applyResize}>Apply</Button>
          <Button size="sm" variant="ghost" onClick={() => setShowResize(false)}>Cancel</Button>
        </div>
      )}

      {/* ---------- Tool options ---------- */}
      <div className="imged__optionbar">
        <ColorField label="Foreground colour (X swaps)" value={color} onChange={setColor} />
        <ColorField label="Background colour" value={altColor} onChange={setAltColor} />
        <div className="imged__sep" aria-hidden />

        {(tool === "brush" || tool === "eraser") && (
          <>
            <label className="imged__field"><span>Size</span>
              <input type="range" min={1} max={300} value={brushSize} onChange={(e) => setBrushSize(+e.target.value)} />
              <b>{brushSize}</b>
            </label>
            <label className="imged__field"><span>Hardness</span>
              <input type="range" min={0} max={100} value={hardness} onChange={(e) => setHardness(+e.target.value)} />
              <b>{hardness}%</b>
            </label>
            <label className="imged__field"><span>Opacity</span>
              <input type="range" min={1} max={100} value={brushOpacity} onChange={(e) => setBrushOpacity(+e.target.value)} />
              <b>{brushOpacity}%</b>
            </label>
          </>
        )}

        {tool === "bucket" && (
          <label className="imged__field"><span>Tolerance</span>
            <input type="range" min={0} max={200} value={tolerance} onChange={(e) => setTolerance(+e.target.value)} />
            <b>{tolerance}</b>
          </label>
        )}

        {(tool === "rect" || tool === "ellipse" || tool === "line") && (
          <>
            {tool !== "line" && (
              <label className="imged__check">
                <input type="checkbox" checked={shapeFilled} onChange={(e) => setShapeFilled(e.target.checked)} />
                <span>Fill</span>
              </label>
            )}
            <label className="imged__field"><span>Stroke</span>
              <input type="range" min={0} max={60} value={strokeWidth} onChange={(e) => setStrokeWidth(+e.target.value)} />
              <b>{strokeWidth}</b>
            </label>
          </>
        )}

        {tool === "text" && (
          <>
            <label className="imged__field imged__field--grow"><span>Text</span>
              <input type="text" aria-label="Text" value={textValue} onChange={(e) => setTextValue(e.target.value)} />
            </label>
            <label className="imged__field"><span>Size</span>
              <NumberField min={6} max={400} value={fontSize} onChange={setFontSize} />
            </label>
            <label className="imged__field imged__field--font"><span>Font</span>
              <select aria-label="Font" value={fontFamily} onChange={(e) => setFontFamily(e.target.value)}>
                {FONTS.map((f) => <option key={f} value={f}>{f.split(",")[0]}</option>)}
              </select>
            </label>
            <Button size="sm" variant={fontBold ? "secondary" : "ghost"} icon="bold"
              aria-label="Bold" onClick={() => setFontBold((v) => !v)} />
            <Button size="sm" variant={fontItalic ? "secondary" : "ghost"} icon="italic"
              aria-label="Italic" onClick={() => setFontItalic((v) => !v)} />
          </>
        )}

        {tool === "select" || (selection && room === "wide") ? selectionActions : selection && (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" icon="tool-select" aria-label="Selection"
                title="Fill, erase, crop to or drop the selection" />
            </PopoverTrigger>
            <PopoverContent>{selectionActions}</PopoverContent>
          </Popover>
        )}

        {tool === "crop" && (
          <div className="imged__group">
            <Button size="sm" variant="primary" onClick={applyCrop} disabled={!cropRect}>Apply crop</Button>
            <Button size="sm" variant="ghost" onClick={() => setCropRect(null)} disabled={!cropRect}>Cancel</Button>
          </div>
        )}
      </div>

      {/* ---------- Body ---------- */}
      <div className="imged__body">
        {/* Tool rail */}
        <nav className="imged__tools" aria-label="Tools">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`imged__tool ${tool === t.id ? "is-active" : ""}`}
              aria-label={t.label}
              aria-pressed={tool === t.id}
              title={`${t.label} (${t.key})`}
              onClick={() => pickTool(t.id)}
            >
              <Icon name={t.icon} size={17} />
            </button>
          ))}
        </nav>

        {/* Stage */}
        <div ref={stageWrapRef} className="imged__stagewrap">
          {image && (
            <div
              className="imged__stage"
              style={{ width: image.width * zoom, height: image.height * zoom }}
            >
              <canvas
                ref={viewRef}
                className="imged__canvas"
                width={image.width}
                height={image.height}
                // Enlarged, to look at the pixels. Made smaller that way, a photo is jagged.
                style={{ width: image.width * zoom, height: image.height * zoom, imageRendering: zoom > 1 ? "pixelated" : undefined }}
              />
              {/* Drawn over the picture and not in it, so that a line is as
                  thin and as sharp at 5% as it is at 3200%. */}
              <svg
                ref={overlayRef}
                className="imged__overlay"
                data-tool={tool}
                data-aim={brushSize * zoom < 6 || undefined}
                viewBox={`0 0 ${image.width} ${image.height}`}
                preserveAspectRatio="none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onPointerLeave={() => setPointerPos(null)}
              >
                {cropRect && (
                  <path className="imged__shade" fillRule="evenodd"
                    d={`M0 0H${image.width}V${image.height}H0Z M${cropRect.x} ${cropRect.y}h${cropRect.w}v${cropRect.h}h${-cropRect.w}z`} />
                )}
                {[cropRect, selection].map((r, i) => r && (
                  <g key={i} className="imged__marquee">
                    <rect x={r.x} y={r.y} width={r.w} height={r.h} />
                    <rect x={r.x} y={r.y} width={r.w} height={r.h} />
                  </g>
                ))}
                {pointerPos && (tool === "brush" || tool === "eraser") && (
                  <g className="imged__ring">
                    <circle cx={pointerPos.x} cy={pointerPos.y} r={brushSize / 2} />
                    <circle cx={pointerPos.x} cy={pointerPos.y} r={brushSize / 2 + 1 / zoom} />
                  </g>
                )}
              </svg>
            </div>
          )}
        </div>

        {/* Right panel */}
        <aside className="imged__panel">
          <section className="imged__section">
            <header className="imged__sectionhead">
              <h3>Layers</h3>
              <div className="imged__group imged__layeractions">
                <Button size="sm" variant="ghost" icon="plus" aria-label="Add layer" title="Add layer" onClick={addLayer} />
                <Button size="sm" variant="ghost" icon="copy" aria-label="Duplicate layer" title="Duplicate layer" onClick={duplicateLayer} />
                <Button size="sm" variant="ghost" icon="arrow-up" aria-label="Raise layer" title="Raise layer" onClick={() => moveLayer(1)} />
                <Button size="sm" variant="ghost" icon="chevron-down" aria-label="Lower layer" title="Lower layer" onClick={() => moveLayer(-1)} />
                <Button size="sm" variant="ghost" icon="layers" aria-label="Merge down" title="Merge down" onClick={mergeLayerDown} />
                <Button size="sm" variant="ghost" icon="trash" aria-label="Delete layer" title="Delete layer"
                  onClick={deleteLayer} disabled={(image?.layers.length ?? 0) <= 1} />
              </div>
            </header>
            <ul ref={layersRef} className="imged__layers">
              {[...(image?.layers ?? [])].reverse().map((l) => (
                <li
                  key={l.id}
                  className={`imged__layer ${l.id === activeId ? "is-active" : ""}`}
                  onClick={() => setActiveId(l.id)}
                >
                  <button
                    type="button"
                    className="imged__layervis"
                    aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
                    title={l.visible ? "Hide layer" : "Show layer"}
                    onClick={(e) => { e.stopPropagation(); patchLayer(l.id, { visible: !l.visible }); }}
                  >
                    <Icon key={String(l.visible)} name={l.visible ? "eye" : "eye-slash"} size={14} />
                  </button>
                  <button
                    type="button"
                    className="imged__layervis"
                    data-lock
                    aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}
                    title={l.locked ? "Unlock layer" : "Lock layer"}
                    onClick={(e) => { e.stopPropagation(); labelLayer(l.id, { locked: !l.locked }); }}
                  >
                    <Icon key={String(l.locked)} name={l.locked ? "lock" : "unlock"} size={14} />
                  </button>
                  <input
                    className="imged__layername"
                    value={l.name}
                    aria-label={`Layer name for ${l.name}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => labelLayer(l.id, { name: e.target.value })}
                  />
                  <span className="imged__layerpct">{Math.round(l.opacity * 100)}%</span>
                </li>
              ))}
            </ul>

            {activeLayer && (
              <div className="imged__layerprops">
                <label className="imged__field"><span>Opacity</span>
                  <input type="range" min={0} max={100} value={Math.round(activeLayer.opacity * 100)}
                    // Each time it is taken hold of is a step of its own.
                    onPointerDown={() => { if (sessionRef.current) sessionRef.current.run = undefined; }}
                    onChange={(e) => patchLayer(activeLayer.id, { opacity: +e.target.value / 100 }, `opacity ${activeLayer.id}`)} />
                  <b>{Math.round(activeLayer.opacity * 100)}%</b>
                </label>
                <label className="imged__field"><span>Blend</span>
                  <select value={activeLayer.blend}
                    onChange={(e) => patchLayer(activeLayer.id, { blend: e.target.value as BlendMode })}>
                    {BLEND_MODES.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </label>
              </div>
            )}
          </section>

          <section className="imged__section">
            <header className="imged__sectionhead">
              <h3>Adjust</h3>
              <div className="imged__group">
                <Button size="sm" variant="ghost" onClick={() => setAdjust(NEUTRAL_ADJUSTMENTS)}
                  disabled={isNeutral(adjust)}>Reset</Button>
                <Button size="sm" variant="primary" onClick={bakeAdjustments}
                  disabled={isNeutral(adjust)}>Apply</Button>
              </div>
            </header>
            <p className="imged__note">Previews on the selected layer. Apply bakes it into the pixels.</p>
            {ADJUST_FIELDS.map((f) => (
              <label key={f.key} className="imged__field">
                <span>{f.label}</span>
                <input
                  type="range"
                  min={f.min}
                  max={f.max}
                  value={adjust[f.key]}
                  onChange={(e) => setAdjust((a) => ({ ...a, [f.key]: +e.target.value }))}
                />
                <b>{adjust[f.key]}{f.unit}</b>
              </label>
            ))}
          </section>
        </aside>
      </div>

      {/* ---------- Status ---------- */}
      <div className="imged__status">
        <span>{image ? `${image.width} × ${image.height}` : "—"}</span>
        <span className="imged__dot" aria-hidden>·</span>
        <span>{image?.layers.length ?? 0} layer{(image?.layers.length ?? 0) === 1 ? "" : "s"}</span>
        <span className="imged__dot" aria-hidden>·</span>
        <span>{typeLabel(fileName)} {formatBytes(bytes)}</span>
        {selection && (
          <>
            <span className="imged__dot" aria-hidden>·</span>
            <span>sel {Math.round(selection.w)} × {Math.round(selection.h)}</span>
          </>
        )}
        <span className="imged__spacer" aria-hidden />
        <span className="imged__pos">
          {pointerPos ? `${Math.floor(pointerPos.x)}, ${Math.floor(pointerPos.y)}` : `${extname(doc.path ?? doc.name).toUpperCase() || "IMG"}`}
        </span>
      </div>
    </div>
  );
}

const ADJUST_FIELDS: Array<{ key: keyof Adjustments; label: string; min: number; max: number; unit: string }> = [
  { key: "brightness", label: "Brightness", min: 0,    max: 300, unit: "%" },
  { key: "contrast",   label: "Contrast",   min: 0,    max: 300, unit: "%" },
  { key: "saturate",   label: "Saturation", min: 0,    max: 300, unit: "%" },
  { key: "hueRotate",  label: "Hue",        min: -180, max: 180, unit: "°" },
  { key: "blur",       label: "Blur",       min: 0,    max: 40,  unit: "px" },
  { key: "grayscale",  label: "Grayscale",  min: 0,    max: 100, unit: "%" },
  { key: "sepia",      label: "Sepia",      min: 0,    max: 100, unit: "%" },
  { key: "invert",     label: "Invert",     min: 0,    max: 100, unit: "%" },
];

/** How far the edge of a brush fades, in pixels. */
function softness(hardness: number, size: number): number {
  const blur = ((100 - hardness) / 100) * (size / 4);
  return blur < 0.4 ? 0 : blur;
}

/** Take in a dab of `radius` at `p`. */
function stretch(s: Stroke, p: { x: number; y: number }, radius: number): void {
  for (const b of [s.reach, s.fresh]) {
    if (!b) continue;
    b.left = Math.min(b.left, p.x - radius);
    b.top = Math.min(b.top, p.y - radius);
    b.right = Math.max(b.right, p.x + radius);
    b.bottom = Math.max(b.bottom, p.y + radius);
  }
}

/** `layer` with the stroke on it, onto a clear `c`. `c` may be clipped to
    `only`, and then what is outside need not be right. */
function lay(
  c: CanvasRenderingContext2D, layer: HTMLCanvasElement, s: Stroke, scratch: HTMLCanvasElement | null, only?: Rect,
): void {
  const moved = s.tool === "move";
  c.drawImage(layer, moved ? Math.round(s.last.x - s.start.x) : 0, moved ? Math.round(s.last.y - s.start.y) : 0);
  if (!moved && scratch) leave(c, s, scratch, only);
}

/** Put the stroke in `scratch` on `c`, all of it at once: where it crosses
    itself it is no darker, and its edge fades evenly along the whole way. */
function leave(c: CanvasRenderingContext2D, s: Stroke, scratch: HTMLCanvasElement, only?: Rect): void {
  c.save();
  if (s.within) clipTo(c, s.within);
  c.globalAlpha = s.opacity;
  if (s.tool === "eraser") c.globalCompositeOperation = "destination-out";
  if (s.blur === 0) {
    c.drawImage(scratch, 0, 0);
  } else {
    // A shadow is a blurred copy in one colour, which is what a soft stroke
    // is. The stroke that casts it stays beside the picture. WebKit has no
    // `filter` on a canvas to blur it with.
    // It takes time by its size, so no more of it than fades into `only`.
    const near = only ? 3 * s.blur : Infinity;
    const x = Math.floor(Math.max(0, s.reach.left, (only?.x ?? 0) - near));
    const y = Math.floor(Math.max(0, s.reach.top, (only?.y ?? 0) - near));
    const w = Math.ceil(Math.min(scratch.width, s.reach.right, only ? only.x + only.w + near : Infinity)) - x;
    const h = Math.ceil(Math.min(scratch.height, s.reach.bottom, only ? only.y + only.h + near : Infinity)) - y;
    const aside = 2 * scratch.width;
    c.shadowColor = s.color;
    c.shadowBlur = 2 * s.blur;
    c.shadowOffsetX = aside;
    if (w > 0 && h > 0) c.drawImage(scratch, x, y, w, h, x - aside, y, w, h);
  }
  c.restore();
}

/** Snap `p` to the nearest 45° ray from `origin`. */
function constrain(origin: { x: number; y: number }, p: { x: number; y: number }) {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const len = Math.hypot(dx, dy);
  return { x: origin.x + Math.cos(angle) * len, y: origin.y + Math.sin(angle) * len };
}

export default ImageEditor;
