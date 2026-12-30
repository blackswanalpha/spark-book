/* ============================================================
   sparkBook · src/editor/PdfReader/index.tsx
   Paged PDF reader built on pdf.js.

   Shape of the thing:
   • `doc.raw` holds the file's bytes as base64; they are decoded
     once and handed straight to pdf.js. Nothing is written back —
     this surface is read-only by design.
   • Pages render lazily. A 400-page report would otherwise rasterise
     400 canvases on open; an IntersectionObserver keeps only what
     is near the viewport painted, and gives the rest back.
   • Print colours go through a print profile. Without `iccUrl` and
     `wasmUrl` pdf.js guesses at CMYK: magenta is pink, black is slate.
   • A real text layer is rendered over each page, so selection,
     copy and search work on the document's own text rather than on
     an image of it.
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
// The legacy build carries its own copies of the newest JavaScript built-ins,
// which the webview of an older system does not have.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useDocs } from "@store/documents";
import { keep, recall, useKept } from "@editor/shared/kept";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { Popover, PopoverContent, PopoverTrigger } from "@ui/Popover";
import { base64ToBytes, base64ByteLength, formatBytes } from "@lib/binary";
import { AskForButton } from "../shared/AskFor";
import { useRoom } from "../SvgEditor/room";
import "./PdfReader.css";
import "../editor.css";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** The files vite.config.ts serves next to the app. */
const bundled = (dir: string) => new URL(`${import.meta.env.BASE_URL}pdfjs/${dir}/`, document.baseURI).href;

type SideMode = "none" | "thumbs" | "outline" | "matches";
type ZoomMode = "fit-width" | "fit-page" | "custom";

interface OutlineNode {
  title: string;
  page: number | null;
  depth: number;
}

interface SearchHit {
  page: number;
  snippet: string;
  count: number;
}

/** A page, and how far into it the top of the window is, as a part of its height. */
interface Spot { page: number; into: number }

const THUMB_WIDTH = 118;
const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function PdfReader({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const raw = doc?.raw ?? "";

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [scale, setScale] = useKept(docId, "scale", 1);
  const [zoomMode, setZoomMode] = useKept<ZoomMode>(docId, "zoom", "fit-width");
  const [rotation, setRotation] = useKept(docId, "turn", 0);
  const [side, setSide] = useKept<SideMode>(docId, "side", "none");
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  /** The words last looked for, and where they are. */
  const [found, setFound] = useState<{ words: string; hits: SearchHit[] } | null>(null);
  const hits = found?.hits ?? null;
  const [searching, setSearching] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Below this the search field and its count no longer fit in the bar.
  const room = useRoom(rootRef, 920, 560);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const textCacheRef = useRef<Map<number, string> | null>(null);
  const firstViewportRef = useRef<{ width: number; height: number } | null>(null);

  /* ==============================================================
     Load
     ============================================================== */
  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setLoading(true);
    setError(null);
    setPdf(null);
    setOutline([]);
    setFound(null);
    textCacheRef.current = null;
    pageRefs.current.clear();

    (async () => {
      try {
        if (!raw) throw new Error("empty");
        const bytes = base64ToBytes(raw);
        task = pdfjs.getDocument({
          data: bytes,
          useSystemFonts: true,
          iccUrl: bundled("iccs"),
          wasmUrl: bundled("wasm"),
          cMapUrl: bundled("cmaps"),
          cMapPacked: true,
          standardFontDataUrl: bundled("standard_fonts"),
          // Left to itself pdf.js reads these over http alone, and the
          // installed app is served from tauri://.
          useWorkerFetch: true,
        });
        const handle = await task.promise;
        if (cancelled) return;
        setPdf(handle);
        setPageCount(handle.numPages);
        const at = Math.min(recall<Spot>(docId, "spot")?.page ?? 1, handle.numPages);
        setCurrent(at);
        setPageInput(String(at));

        const first = await handle.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        firstViewportRef.current = { width: vp.width, height: vp.height };

        const raw_outline = await handle.getOutline().catch(() => null);
        if (raw_outline && !cancelled) {
          setOutline(await flattenOutline(handle, raw_outline, 0));
        }
      } catch {
        if (!cancelled) {
          setError(
            raw ? "This file could not be opened as a PDF." : "The document is empty.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      // Destroying tears down the worker; leaking one per tab switch would
      // pile up background threads for the life of the session.
      task?.destroy().catch(() => {});
    };
  }, [raw, docId]);

  /* ==============================================================
     Zoom
     ============================================================== */
  const recomputeFit = useCallback(() => {
    const el = scrollRef.current;
    const vp = firstViewportRef.current;
    if (!el || !vp) return;
    const swapped = rotation % 180 !== 0;
    const w = swapped ? vp.height : vp.width;
    const h = swapped ? vp.width : vp.height;
    if (zoomMode === "fit-width") {
      setScale(Math.max(0.1, (el.clientWidth - 48) / w));
    } else if (zoomMode === "fit-page") {
      setScale(Math.max(0.1, Math.min((el.clientWidth - 48) / w, (el.clientHeight - 48) / h)));
    }
  }, [zoomMode, rotation, setScale]);

  useEffect(() => {
    recomputeFit();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(recomputeFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [recomputeFit, pdf]);

  const nudgeZoom = useCallback((dir: 1 | -1) => {
    setZoomMode("custom");
    setScale((s) => {
      const next = dir > 0
        ? ZOOM_PRESETS.find((p) => p > s + 1e-3) ?? Math.min(8, s * 1.25)
        : [...ZOOM_PRESETS].reverse().find((p) => p < s - 1e-3) ?? Math.max(0.1, s / 1.25);
      return next;
    });
  }, [setScale, setZoomMode]);

  /* ==============================================================
     Navigation
     ============================================================== */
  const goToPage = useCallback((n: number) => {
    const target = Math.max(1, Math.min(pageCount || 1, Math.round(n)));
    const el = pageRefs.current.get(target);
    const scroller = scrollRef.current;
    if (el && scroller) {
      scroller.scrollTop = el.offsetTop - 12;
    }
    setCurrent(target);
    setPageInput(String(target));
  }, [pageCount]);

  /* Track which page is under the top of the viewport so the counter and
     the thumbnail highlight follow the scroll. */
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !pageCount) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const mid = scroller.scrollTop + scroller.clientHeight * 0.35;
        let best = 1;
        for (const [n, el] of pageRefs.current) {
          if (el.offsetTop <= mid) best = Math.max(best, n);
        }
        const on = pageRefs.current.get(best);
        if (on) keep(docId, "spot", { page: best, into: (scroller.scrollTop - on.offsetTop) / (on.offsetHeight || 1) } satisfies Spot);
        setCurrent((c) => (c === best ? c : best));
        setPageInput((p) => (p === String(best) ? p : String(best)));
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [docId, pageCount]);

  /* Back to where the tab was left. A page has no height until it has been
     read, so this waits for every page up to that one, and for the line above
     them that says the document is opening to be gone. */
  useEffect(() => {
    const spot = recall<Spot>(docId, "spot");
    if (!pdf || loading || !pageCount || !spot) return;
    let tries = 120;
    let frame = requestAnimationFrame(function settle() {
      const pages = Array.from({ length: Math.min(spot.page, pageCount) }, (_, i) => pageRefs.current.get(i + 1));
      if (pages.some((el) => !el?.style.height) && --tries > 0) { frame = requestAnimationFrame(settle); return; }
      const el = pages.at(-1);
      if (el && scrollRef.current) scrollRef.current.scrollTop = el.offsetTop + spot.into * el.offsetHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [docId, pdf, loading, pageCount]);

  /* The pages get another height when the zoom, the turn or the room for them
     changes. What was at the top of the window stays there. */
  useLayoutEffect(() => {
    const spot = recall<Spot>(docId, "spot");
    const el = spot && pageRefs.current.get(spot.page);
    if (el && scrollRef.current) scrollRef.current.scrollTop = el.offsetTop + spot.into * el.offsetHeight;
  }, [docId, scale, rotation]);

  /* ==============================================================
     Search
     ============================================================== */
  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!pdf || q.length < 2) {
      setFound(null);
      setSide((s) => (s === "matches" ? "none" : s));
      return;
    }
    setSearching(true);
    try {
      if (!textCacheRef.current) {
        // Extracting every page's text is the expensive part; do it once
        // per document and reuse it for later queries.
        const cache = new Map<number, string>();
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          const content = await page.getTextContent();
          cache.set(n, content.items.map((i) => ("str" in i ? i.str : "")).join(" "));
        }
        textCacheRef.current = cache;
      }
      const needle = q.toLowerCase();
      const hits: SearchHit[] = [];
      for (const [n, text] of textCacheRef.current) {
        const hay = text.toLowerCase();
        let count = 0;
        let at = hay.indexOf(needle);
        const firstAt = at;
        while (at !== -1) { count++; at = hay.indexOf(needle, at + needle.length); }
        if (count > 0) {
          const from = Math.max(0, firstAt - 40);
          hits.push({
            page: n,
            count,
            snippet: `${from > 0 ? "…" : ""}${text.slice(from, firstAt + needle.length + 60).trim()}…`,
          });
        }
      }
      setFound({ words: q, hits });
      setSide((s) => (hits.length ? "matches" : s === "matches" ? "none" : s));
      if (hits.length) goToPage(hits[0].page);
    } finally {
      setSearching(false);
    }
  }, [pdf, query, goToPage, setSide]);

  const totalMatches = useMemo(
    () => (hits ? hits.reduce((n, h) => n + h.count, 0) : 0),
    [hits],
  );

  /* ==============================================================
     Keyboard
     ============================================================== */
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT") return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === "=" || e.key === "+") { e.preventDefault(); nudgeZoom(1); }
      else if (e.key === "-") { e.preventDefault(); nudgeZoom(-1); }
      else if (e.key === "0") { e.preventDefault(); setZoomMode("custom"); setScale(1); }
      return;
    }
    if (e.key === "PageDown" || e.key === "n") { e.preventDefault(); goToPage(current + 1); }
    else if (e.key === "PageUp" || e.key === "p") { e.preventDefault(); goToPage(current - 1); }
    else if (e.key === "Home") { e.preventDefault(); goToPage(1); }
    else if (e.key === "End") { e.preventDefault(); goToPage(pageCount); }
  }, [current, pageCount, goToPage, nudgeZoom, setScale, setZoomMode]);

  if (!doc) return null;

  // The list of matches is not kept with the tab, but the open side is.
  const shownSide = side === "matches" && !hits?.length ? "none" : side;

  const search = (
    <div className="pdfv__search">
      <Icon name="search" size={13} />
      <input
        aria-label="Search the document"
        placeholder="Search…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") void runSearch(); }}
      />
      {hits && (
        <span className="pdfv__hitcount">
          {hits.length === 0 ? "No matches" : `${totalMatches} in ${hits.length} page${hits.length === 1 ? "" : "s"}`}
        </span>
      )}
      <Button size="sm" variant="secondary" loading={searching} onClick={() => void runSearch()}>Find</Button>
    </div>
  );

  return (
    <div ref={rootRef} className="pdfv" data-room={room} data-takes-keys tabIndex={0} onKeyDown={onKeyDown}>
      {/* ---------- Toolbar ---------- */}
      <div className="pdfv__toolbar">
        <div className="pdfv__group">
          <Button size="sm" variant={side === "thumbs" ? "secondary" : "ghost"} icon="grid"
            aria-label="Thumbnails" aria-pressed={side === "thumbs"} title="Page thumbnails"
            onClick={() => setSide((s) => (s === "thumbs" ? "none" : "thumbs"))} />
          <Button size="sm" variant={side === "outline" ? "secondary" : "ghost"} icon="list-ul"
            aria-label="Outline" aria-pressed={side === "outline"} title="Document outline"
            onClick={() => setSide((s) => (s === "outline" ? "none" : "outline"))}
            disabled={outline.length === 0} />
        </div>

        <div className="pdfv__sep" aria-hidden />

        <div className="pdfv__group">
          <Button size="sm" variant="ghost" icon="chevron-up" aria-label="Previous page"
            title="Previous page (PageUp)" onClick={() => goToPage(current - 1)} disabled={current <= 1} />
          <input
            className="pdfv__pageinput"
            aria-label="Page number"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(e) => { if (e.key === "Enter") goToPage(+pageInput || 1); }}
            onBlur={() => setPageInput(String(current))}
          />
          <span className="pdfv__count">/ {pageCount || "—"}</span>
          <Button size="sm" variant="ghost" icon="chevron-down" aria-label="Next page"
            title="Next page (PageDown)" onClick={() => goToPage(current + 1)} disabled={current >= pageCount} />
        </div>

        <div className="pdfv__sep" aria-hidden />

        <div className="pdfv__group">
          <Button size="sm" variant="ghost" icon="minus" aria-label="Zoom out" onClick={() => nudgeZoom(-1)} />
          <span className="pdfv__zoom">{Math.round(scale * 100)}%</span>
          <Button size="sm" variant="ghost" icon="plus" aria-label="Zoom in" onClick={() => nudgeZoom(1)} />
          <Button size="sm" variant={zoomMode === "fit-width" ? "secondary" : "ghost"}
            onClick={() => setZoomMode("fit-width")} title="Fit page width">Width</Button>
          <Button size="sm" variant={zoomMode === "fit-page" ? "secondary" : "ghost"}
            onClick={() => setZoomMode("fit-page")} title="Fit whole page">Page</Button>
          <Button size="sm" variant="ghost" icon="refresh" aria-label="Rotate"
            title="Rotate 90°" onClick={() => setRotation((r) => (r + 90) % 360)} />
        </div>

        <div className="pdfv__spacer" aria-hidden />

        {room === "wide" ? search : (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" icon="search" aria-label="Search" title="Search the document" />
            </PopoverTrigger>
            <PopoverContent align="end" className="pdfv__searchpop">{search}</PopoverContent>
          </Popover>
        )}
      </div>

      {/* ---------- Body ---------- */}
      <div className="pdfv__body" data-side={shownSide}>
        {shownSide !== "none" && (
          <aside className="pdfv__side">
            {side === "thumbs" && pdf && (
              <ul className="pdfv__thumbs">
                {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                  <li key={n}>
                    <button
                      type="button"
                      className={`pdfv__thumb ${n === current ? "is-active" : ""}`}
                      onClick={() => goToPage(n)}
                      aria-label={`Go to page ${n}`}
                      aria-current={n === current}
                    >
                      <Thumbnail pdf={pdf} pageNumber={n} rotation={rotation} />
                      <span>{n}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {side === "outline" && (
              <ul className="pdfv__outline">
                {outline.map((node, i) => (
                  <li key={`${node.title}-${i}`} style={{ paddingLeft: 8 + node.depth * 12 }}>
                    <button type="button" disabled={node.page == null}
                      onClick={() => node.page != null && goToPage(node.page)}>
                      {node.title || "Untitled"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {side === "matches" && hits && (
              <ul className="pdfv__results" aria-label="Matches">
                {hits.map((h) => (
                  <li key={h.page}>
                    <button type="button" onClick={() => goToPage(h.page)} aria-current={h.page === current}>
                      <span className="pdfv__resulthead"><b>p.{h.page}</b>{h.count > 1 && <em>×{h.count}</em>}</span>
                      <span>{h.snippet}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}

        <div ref={scrollRef} className="pdfv__scroll">
          {loading && <div className="pdfv__state">Opening document…</div>}
          {error && (
            <div className="pdfv__state pdfv__state--error" role="alert">
              <Icon name="alert" size={20} />
              <p>{error}</p>
              <AskForButton what="a PDF" />
            </div>
          )}
          {pdf && Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
            <PdfPage
              key={n}
              pdf={pdf}
              pageNumber={n}
              scale={scale}
              rotation={rotation}
              scrollRef={scrollRef}
              highlight={hits?.some((h) => h.page === n) ? found!.words : ""}
              pageRefs={pageRefs}
            />
          ))}
        </div>
      </div>

      {/* ---------- Status ---------- */}
      <div className="pdfv__status">
        <span>Page {current} of {pageCount || "—"}</span>
        <span className="pdfv__dot" aria-hidden>·</span>
        <span>{formatBytes(base64ByteLength(raw))}</span>
        <span className="pdfv__spacer" aria-hidden />
        <span className="pdfv__hint">PageUp/PageDown to page · Ctrl +/− to zoom · text is selectable</span>
      </div>
    </div>
  );
}

/* ==================================================================
   One page: canvas + selectable text layer, rendered when near view
   ================================================================== */
function PdfPage({
  pdf, pageNumber, scale, rotation, scrollRef, highlight, pageRefs,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  scrollRef: React.RefObject<HTMLDivElement>;
  highlight: string;
  /* The shared page map, not a callback: an inline `register` prop would
     change identity on every parent render — which happens on every scroll
     tick — and tear down this page's IntersectionObserver each time. */
  pageRefs: React.MutableRefObject<Map<number, HTMLDivElement>>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [painted, setPainted] = useState(false);
  const [textReady, setTextReady] = useState(0);
  /** The page as the file shows it, at 100%, and the size of its unit. */
  const [upright, setUpright] = useState<{ width: number; height: number; unit: number } | null>(null);

  /* Placeholder geometry so the scrollbar is correct before a page paints. */
  useEffect(() => {
    let cancelled = false;
    pdf.getPage(pageNumber).then((page: PDFPageProxy) => {
      if (cancelled) return;
      const { width, height } = turnedViewport(page, 1, 0);
      setUpright({ width, height, unit: page.userUnit || 1 });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [pdf, pageNumber]);
  const onSide = rotation % 180 !== 0;
  const size = upright && {
    width: (onSide ? upright.height : upright.width) * scale,
    height: (onSide ? upright.width : upright.height) * scale,
    // The text is laid out in parts of this, so it is over its words at
    // every step of the zoom without being laid out again.
    "--total-scale-factor": scale * upright.unit,
  } as React.CSSProperties;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const map = pageRefs.current;
    map.set(pageNumber, el);
    const io = new IntersectionObserver(
      (entries) => setNear(entries.some((e) => e.isIntersecting)),
      // A generous margin means a page is ready by the time it is scrolled to.
      { root: scrollRef.current, rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => { io.disconnect(); map.delete(pageNumber); };
  }, [pageNumber, pageRefs, scrollRef]);

  /* The picture of the page. It is drawn aside and put in place when it is
     whole: sizing a canvas empties it, so drawing in place showed a white
     page at every step of the zoom. Until then the last one is stretched. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!near) {
      canvas.width = canvas.height = 0;
      setPainted(false);
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const next = await paint(page, turnedViewport(page, scale * dpr, rotation), (t) => { task = t; });
      if (cancelled) return;
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext("2d")?.drawImage(next, 0, 0);
      next.width = next.height = 0;
      setPainted(true);
    })().catch(() => { /* superseded by a newer scale or rotation, or unmounted */ });
    return () => { cancelled = true; task?.cancel(); };
  }, [pdf, pageNumber, scale, rotation, near]);

  /* The text to select. It stays when the page is out of sight, or a
     selection over many pages would lose its beginning. */
  useEffect(() => {
    const host = textRef.current;
    if (!near || !host) return;
    let cancelled = false;
    (async () => {
      const page = await pdf.getPage(pageNumber);
      const textContentSource = await page.getTextContent();
      if (cancelled) return;
      const viewport = turnedViewport(page, 1, rotation);
      host.replaceChildren();
      await new pdfjs.TextLayer({ textContentSource, container: host, viewport }).render();
      if (!cancelled) setTextReady((n) => n + 1);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [pdf, pageNumber, rotation, near]);

  useEffect(() => {
    if (textRef.current) applyHighlight(textRef.current, highlight);
  }, [highlight, textReady]);

  return (
    <div
      ref={rootRef}
      className="pdfv__page"
      data-page={pageNumber}
      data-painted={painted || undefined}
      style={size ?? undefined}
    >
      <canvas ref={canvasRef} className="pdfv__canvas" />
      <div ref={textRef} className="textLayer" />
      {!painted && <div className="pdfv__pagehint">Page {pageNumber}</div>}
    </div>
  );
}

/* ==================================================================
   Thumbnail
   ================================================================== */
function Thumbnail({ pdf, pageNumber, rotation }: { pdf: PDFDocumentProxy; pageNumber: number; rotation: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)),
      { root: el.closest(".pdfv__side"), rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const wide = turnedViewport(page, 1, rotation).width;
      const next = await paint(page, turnedViewport(page, (THUMB_WIDTH * dpr) / wide, rotation), (t) => { task = t; });
      const canvas = ref.current;
      if (cancelled || !canvas) return;
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext("2d")?.drawImage(next, 0, 0);
    })().catch(() => {});
    return () => { cancelled = true; task?.cancel(); };
  }, [pdf, pageNumber, rotation, near]);
  return <canvas ref={ref} width={THUMB_WIDTH} height={153} style={{ width: THUMB_WIDTH }} />;
}

/* ==================================================================
   Helpers
   ================================================================== */

/** The page at `viewport`, on a canvas of its own. `started` gets the task,
    so the caller can stop it. */
async function paint(page: PDFPageProxy, viewport: ReturnType<PDFPageProxy["getViewport"]>, started: (task: RenderTask) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const task = page.render({ canvas, viewport });
  started(task);
  await task.promise;
  return canvas;
}

/** The page turned `turn` degrees from the way the file shows it. pdf.js
    reads `rotation` as absolute, so passing the reader's own angle alone
    would drop the page's /Rotate and lay a rotated scan on its side. */
function turnedViewport(page: PDFPageProxy, scale: number, turn: number) {
  return page.getViewport({ scale, rotation: (page.rotate + turn) % 360 });
}

/** Mark every text span containing `needle`, so a search result is
    visible on the page and not only in the results list. */
function applyHighlight(container: HTMLElement, needle: string) {
  const q = needle.toLowerCase();
  for (const span of Array.from(container.querySelectorAll("span"))) {
    span.classList.toggle("is-hit", q !== "" && (span.textContent ?? "").toLowerCase().includes(q));
  }
}

/** Flatten pdf.js's nested outline into rows with a resolved page number. */
async function flattenOutline(
  pdf: PDFDocumentProxy,
  items: Array<{ title: string; dest: unknown; items?: unknown[] }>,
  depth: number,
): Promise<OutlineNode[]> {
  const out: OutlineNode[] = [];
  for (const item of items) {
    let page: number | null = null;
    try {
      const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
      if (Array.isArray(dest) && dest[0]) {
        page = (await pdf.getPageIndex(dest[0] as never)) + 1;
      }
    } catch {
      page = null;   // a broken destination should not hide the whole outline
    }
    out.push({ title: item.title, page, depth });
    if (Array.isArray(item.items) && item.items.length) {
      out.push(...(await flattenOutline(pdf, item.items as never, depth + 1)));
    }
  }
  return out;
}

export default PdfReader;
