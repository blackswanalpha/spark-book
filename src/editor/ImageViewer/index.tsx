/* ============================================================
   sparkBook · src/editor/ImageViewer/index.tsx
   Read-only raster surface for png/jpg/gif/webp/bmp/ico/avif, and
   for tiff, psd and others that `@lib/picture` reads.

   Principles:
   • File is source of truth. `doc.raw` holds base64 bytes; this
     surface never writes them back.
   • View transforms (zoom / pan / rotate / flip) are kept with the
     tab, not edits — the file on disk is untouched.
   • Hand off to the image editor with one click; the editor reads
     the same bytes.
   ============================================================ */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { imageMime, extname } from "@bridge/commands";
import { base64ToBytes, base64ToObjectUrl, base64ByteLength, formatBytes } from "@lib/binary";
import { decodedUrl } from "@lib/picture";
import { useKept } from "../shared/kept";
import { AskForButton } from "../shared/AskFor";
import { OnlyLook } from "../shared/onlyLook";
import { useRoom } from "../SvgEditor/room";
import "./ImageViewer.css";
import "../editor.css";

const ZOOM_MIN = 0.02;
const ZOOM_MAX = 64;
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

type Backdrop = "checker" | "dark" | "light";

/** Next zoom stop above/below `z`, so the buttons feel like a camera. */
function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) {
    const hit = ZOOM_STEPS.find((s) => s > z + 1e-6);
    return Math.min(ZOOM_MAX, hit ?? z * 1.5);
  }
  const hit = [...ZOOM_STEPS].reverse().find((s) => s < z - 1e-6);
  return Math.max(ZOOM_MIN, hit ?? z / 1.5);
}

export function ImageViewer({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);

  /** How large the picture is, and how far its middle is from the pane's. */
  const [place, setPlace] = useKept(docId, "view-place", { zoom: 1, x: 0, y: 0 });
  const { zoom } = place;
  const [fitMode, setFitMode] = useKept(docId, "view-fit", true);
  // In degrees, by 90 at a time. It is not brought back under 360, or the
  // fourth turn to the right would spin the picture three turns to the left.
  const [rotation, setRotation] = useKept(docId, "view-rotation", 0);
  // Along the sides of the picture itself, before it is rotated.
  const [flipX, setFlipX] = useKept(docId, "view-flip-x", false);
  const [flipY, setFlipY] = useKept(docId, "view-flip-y", false);
  const look = useContext(OnlyLook);
  const [backdrop, setBackdrop] = useKept<Backdrop>(docId, "view-backdrop", "checker");
  /** A button moves the picture there. Under the hand it is there at once. */
  const [eased, setEased] = useState(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const room = useRoom(rootRef);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const mime = useMemo(() => imageMime(doc?.path ?? doc?.name ?? ""), [doc?.path, doc?.name]);
  const raw = doc?.raw ?? "";

  /* Object URL rather than a data URI: a 10 MB PNG as a data URI is a
     10 MB string the webview re-parses on every re-render. */
  const [url, setUrl] = useState<string | null>(null);
  /** The address the engine could show nothing from. */
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    setUnread(null);
    if (!raw) { setUrl(null); return; }
    let objectUrl: string | null = null;
    try {
      objectUrl = base64ToObjectUrl(raw, mime);
      setUrl(objectUrl);
      setError(null);
    } catch {
      setUrl(null);
      setError("This picture is damaged, or of a kind that sparkBook cannot read.");
    }
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [raw, mime]);
  const name = doc?.path ?? doc?.name ?? "";
  useEffect(() => {
    if (!unread) return;
    let gone = false;
    let made: string | null = null;
    const stop = new AbortController();
    decodedUrl(base64ToBytes(raw), name, stop.signal).then((to) => {
      if (gone) { URL.revokeObjectURL(to); return; }
      made = to;
      setUrl(to);
    }, (e: Error) => { if (!gone) setError(e.message); });
    return () => { gone = true; stop.abort(); if (made) URL.revokeObjectURL(made); };
    // `unread` is of these bytes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  const byteSize = useMemo(() => base64ByteLength(raw), [raw]);

  /* ---------- Fit ---------- */
  const computeFit = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !natural) return 1;
    // Rotation swaps the axes, so fit has to measure the rotated box.
    const swapped = rotation % 180 !== 0;
    const w = swapped ? natural.h : natural.w;
    const h = swapped ? natural.w : natural.h;
    const pad = 48;
    const sx = (vp.clientWidth - pad) / w;
    const sy = (vp.clientHeight - pad) / h;
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.min(sx, sy)));
  }, [natural, rotation]);

  const applyFit = useCallback(() => {
    setEased(true);
    setPlace({ zoom: computeFit(), x: 0, y: 0 });
    setFitMode(true);
  }, [computeFit, setPlace, setFitMode]);

  const applyActual = useCallback(() => {
    setEased(true);
    setPlace({ zoom: 1, x: 0, y: 0 });
    setFitMode(false);
  }, [setPlace, setFitMode]);

  // Re-fit whenever the pane resizes while fit mode is on.
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const refit = () => { if (fitMode && natural) setPlace((p) => ({ ...p, zoom: computeFit() })); };
    // With the turn that made it necessary, so that both are one movement.
    refit();
    const ro = new ResizeObserver(() => {
      if (!fitMode || !natural || place.zoom === computeFit()) return;
      setEased(false);
      refit();
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [fitMode, natural, computeFit, setPlace, place.zoom]);

  /* ---------- Interaction ---------- */
  /** Zoom around a point on screen, or the middle of the pane. */
  const zoomTo = useCallback((next: (z: number) => number, at?: { clientX: number; clientY: number }) => {
    const vp = viewportRef.current?.getBoundingClientRect();
    const x = at && vp ? at.clientX - vp.left - vp.width / 2 : 0;
    const y = at && vp ? at.clientY - vp.top - vp.height / 2 : 0;
    setEased(!at);
    setFitMode(false);
    setPlace((p) => {
      const zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next(p.zoom)));
      const k = zoom / p.zoom;
      return { zoom, x: x - (x - p.x) * k, y: y - (y - p.y) * k };
    });
  }, [setPlace, setFitMode]);
  const panBy = useCallback((dx: number, dy: number) => {
    setEased(false);
    setPlace((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  }, [setPlace]);

  /* React listens for the wheel without the right to stop it, and the
     webview would go on to zoom the whole app. */
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) zoomTo((z) => z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e);
      else if (!fitMode) panBy(-e.deltaX, -e.deltaY);
      else return;
      e.preventDefault();
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [zoomTo, panBy, fitMode]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    panBy(e.clientX - d.x, e.clientY - d.y);
    dragRef.current = { x: e.clientX, y: e.clientY };
  }, [panBy]);

  const endDrag = useCallback(() => { dragRef.current = null; }, []);

  const rotate = useCallback((dir: 1 | -1) => {
    setEased(true);
    setRotation((r) => r + dir * 90);
  }, [setRotation]);

  // Across the screen, whichever way up the picture is.
  const onSide = rotation % 180 !== 0;
  const flip = useCallback((axis: "x" | "y") => {
    setEased(true);
    ((axis === "x") !== onSide ? setFlipX : setFlipY)((v) => !v);
  }, [onSide, setFlipX, setFlipY]);
  const flippedAcross = onSide ? flipY : flipX;
  const flippedDown = onSide ? flipX : flipY;

  const reset = useCallback(() => {
    setRotation((r) => Math.round(r / 360) * 360); setFlipX(false); setFlipY(false); applyFit();
  }, [applyFit, setRotation, setFlipX, setFlipY]);

  /* Keyboard: the surface owns focus, so the shortcuts do not fight
     the code editor's bindings. */
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (look && /^[rhv]$/i.test(e.key)) return;
    const step = e.shiftKey ? 80 : 24;
    switch (e.key) {
      case "+": case "=": zoomTo((z) => stepZoom(z, 1)); break;
      case "-": case "_": zoomTo((z) => stepZoom(z, -1)); break;
      case "0": applyActual(); break;
      case "f": case "F": applyFit(); break;
      case "r": rotate(1); break;
      case "R": rotate(-1); break;
      case "h": flip("x"); break;
      case "v": flip("y"); break;
      case "ArrowLeft":  panBy(step, 0); break;
      case "ArrowRight": panBy(-step, 0); break;
      case "ArrowUp":    panBy(0, step); break;
      case "ArrowDown":  panBy(0, -step); break;
      default: return;
    }
    e.preventDefault();
  }, [look, applyActual, applyFit, rotate, flip, zoomTo, panBy]);

  if (!doc) return null;

  const turned = ((rotation % 360) + 360) % 360;
  const transform =
    `translate(${place.x}px, ${place.y}px) rotate(${rotation}deg) ` +
    `scale(${zoom * (flipX ? -1 : 1)}, ${zoom * (flipY ? -1 : 1)})`;

  return (
    <div ref={rootRef} className="img-view" data-backdrop={backdrop} data-room={room}>
      <div className="img-view__toolbar">
        <div className="img-view__group">
          <Button size="sm" variant="ghost" icon="minus" aria-label="Zoom out"
            title="Zoom out (−)"
            onClick={() => zoomTo((z) => stepZoom(z, -1))} />
          <span className="img-view__zoom" title="Current zoom">{Math.round(zoom * 100)}%</span>
          <Button size="sm" variant="ghost" icon="plus" aria-label="Zoom in"
            title="Zoom in (+)"
            onClick={() => zoomTo((z) => stepZoom(z, 1))} />
          <Button size="sm" variant={fitMode ? "secondary" : "ghost"} onClick={applyFit} title="Fit to window (F)">Fit</Button>
          <Button size="sm" variant={!fitMode && zoom === 1 ? "secondary" : "ghost"} onClick={applyActual} title="Actual size (0)">1:1</Button>
        </div>

        <div className="img-view__sep" aria-hidden />

        {/* Turned here is not turned in the file. On the stage that would mislead. */}
        {!look && <>
        <div className="img-view__group">
          <Button size="sm" variant="ghost" icon="reset" aria-label="Rotate left"
            title="Rotate left (Shift+R)" onClick={() => rotate(-1)} />
          <Button size="sm" variant="ghost" icon="refresh" aria-label="Rotate right"
            title="Rotate right (R)" onClick={() => rotate(1)} />
          <Button size="sm" variant={flippedAcross ? "secondary" : "ghost"} icon="flip-h" aria-label="Flip horizontal" aria-pressed={flippedAcross}
            onClick={() => flip("x")} title="Flip horizontal (H)" />
          <Button size="sm" variant={flippedDown ? "secondary" : "ghost"} icon="flip-v" aria-label="Flip vertical" aria-pressed={flippedDown}
            onClick={() => flip("y")} title="Flip vertical (V)" />
          <Button size="sm" variant="ghost" onClick={reset} title="Undo zoom, rotation and flips">Reset view</Button>
        </div>

        <div className="img-view__sep" aria-hidden />
        </>}

        <div className="img-view__group" role="group" aria-label="Backdrop">
          {(["checker", "dark", "light"] as Backdrop[]).map((b) => (
            <button
              key={b}
              type="button"
              className={`img-view__swatch img-view__swatch--${b} ${backdrop === b ? "is-active" : ""}`}
              aria-label={`${b} backdrop`}
              aria-pressed={backdrop === b}
              title={`${b} backdrop`}
              onClick={() => setBackdrop(b)}
            />
          ))}
        </div>
      </div>

      <div
        ref={viewportRef}
        className="img-view__viewport"
        data-takes-keys
        tabIndex={0}
        role={error ? "group" : "img"}
        aria-label={`${doc.name}${natural ? `, ${natural.w} by ${natural.h} pixels` : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => (fitMode ? applyActual() : applyFit())}
        onKeyDown={onKeyDown}
      >
        {error ? (
          <div className="img-view__empty" role="alert">
            <Icon name="alert" size={22} />
            <p>{error}</p>
            <AskForButton what="a PNG" />
          </div>
        ) : url && url !== unread ? (
          <img
            className="img-view__img"
            data-ready={natural ? "" : undefined}
            data-eased={eased ? "" : undefined}
            src={url}
            alt={doc.name}
            draggable={false}
            // Enlarged, to look at the pixels. Made smaller that way, a photo is jagged.
            style={{ transform, imageRendering: zoom > 1 ? "pixelated" : undefined }}
            onLoad={(e) => {
              const el = e.currentTarget;
              setNatural({ w: el.naturalWidth, h: el.naturalHeight });
            }}
            onError={() => (unread ? setError("This picture is damaged, or of a kind that sparkBook cannot read.") : setUnread(url))}
          />
        ) : (
          <div className="img-view__empty"><p>Loading…</p></div>
        )}
      </div>

      <div className="img-view__info">
        <span>{natural ? `${natural.w} × ${natural.h}` : "—"}</span>
        <span className="img-view__dot" aria-hidden>·</span>
        <span>{(extname(doc.path ?? doc.name) || "img").toUpperCase()}</span>
        <span className="img-view__dot" aria-hidden>·</span>
        <span>{formatBytes(byteSize)}</span>
        {turned !== 0 && (<><span className="img-view__dot" aria-hidden>·</span><span>{turned}°</span></>)}
        <span className="img-view__spacer" aria-hidden />
        <span className="img-view__hint">Ctrl+wheel zoom · wheel or drag to pan · double-click toggles fit</span>
      </div>
    </div>
  );
}

export default ImageViewer;
