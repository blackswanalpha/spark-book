/* ============================================================
   sparkBook · src/editor/HtmlPreview/index.tsx
   No-server HTML webview.  Renders the active document's
   raw HTML inside an <iframe srcdoc> after inlining local
   assets (CSS, scripts, pictures) via the Tauri bridge
   `readFile`.  No localhost HTTP server is spawned — all
   resolution is done through the host FS commands.

   Behaviours:
   • Resolves relative href/src against the document's
     parent directory (doc.path).
   • Stays where it was scrolled to while the page is edited.
   • Leaves http(s)://, data:, blob:, // URLs untouched.
   • Shows bundled warnings inline.
   • Code ↔ Preview split toggle (CodeMirror for editing).
   • Reload, desktop or mobile width, zoom.
   • Browser mock: works with MEMORY_FS.
   ============================================================ */
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EditorView, keymap, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { html as htmlLang } from "@codemirror/lang-html";
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching, HighlightStyle } from "@codemirror/language";
import { tagExtension } from "../CodeEditor/highlightBridge";
import { useDocs } from "@store/documents";
import { caretStays, restoreViewState, trackScroll } from "@editor/CodeEditor/viewState";
import { keep, recall, useKept } from "@editor/shared/kept";
import { arrive } from "../SvgEditor/motion";
import { useTheme } from "@theme/ThemeProvider";
import { Button } from "@ui/Button";
import { bundleHtml } from "./bundle";
import { bindEditEvents, findKeymap, findPanels } from "@editor/CodeEditor/editEvents";
import { documentText } from "@editor/shared/text/documentText";
import { useFileDrop } from "@editor/shared/text/fileDrop";
import { editorSettings } from "@editor/shared/text/editorSettings";
import { useWidthSteps } from "@ui/useWidthSteps";
import { onFileChanged } from "@bridge/events";
import { OnlyLook } from "@editor/shared/onlyLook";
import "./HtmlPreview.css";
import "../editor.css";

/** What a page is made of besides itself. */
const PART = /\.(css|m?js|json|svg|png|jpe?g|gif|webp|avif|woff2?|ttf|otf)$/i;

/** Where the stylesheet makes the toolbar roomier, in pixels. */
const STEPS = [520] as const;

/** Every pause in the typing is a new page, which would start at its top. So
    the page tells where it is scrolled to, and the next one goes there. The
    frame is closed to the app, and only messages get out of it. */
const scrolledTo = ([left, top]: [number, number]) => `<script>(() => {
  document.currentScript.remove();
  const go = () => scrollTo({ left: ${left}, top: ${top}, behavior: "instant" });
  addEventListener("DOMContentLoaded", go);
  // Again once the pictures have their size.
  addEventListener("load", go);
  addEventListener("scroll", () => parent.postMessage({ sparkBookScroll: [scrollX, scrollY] }, "*"));
})()</script>`;

export function HtmlPreview({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const { isDark } = useTheme();

  // Empty until it is bundled: a page shown before that runs its scripts twice.
  const [srcDoc, setSrcDoc] = useState("");
  /** Goes up to start the frame over. The same page again would not, and a
      link can have led away from it. */
  const [turn, setTurn] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [showCode, setShowCode] = useKept(docId, "code", true);
  const [device, setDevice] = useKept<"desktop" | "mobile">(docId, "device", "desktop");
  const [zoom, setZoom] = useKept(docId, "zoom", 1);
  const zoomBy = (step: number) => setZoom((z) => Math.min(2, Math.max(0.5, Math.round((z + step) * 10) / 10)));

  const rootRef = useRef<HTMLDivElement>(null);
  useFileDrop(rootRef);
  useWidthSteps(rootRef, STEPS);

  // CodeMirror for the HTML source
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment()).current;

  useEffect(() => {
    if (!ref.current || !doc) return;
    const text = documentText(docId);
    const state = EditorState.create({
      doc: text.doc,
      extensions: [
        editorSettings(docId),
        text.extensions,
        findPanels,
        caretStays,
        highlightActiveLine(),
        bracketMatching(),
        htmlLang(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        syntaxHighlighting(HighlightStyle.define([
          { tag: tagExtension.tagName, color: "var(--syn-tag)" },
          { tag: tagExtension.attributeName, color: "var(--syn-attr)" },
          { tag: tagExtension.string, color: "var(--syn-string)" },
          { tag: tagExtension.comment, color: "var(--syn-comment)", fontStyle: "italic" },
          { tag: tagExtension.keyword, color: "var(--syn-keyword)", fontWeight: "600" },
        ])),
        keymap.of([...defaultKeymap, ...historyKeymap, ...findKeymap, indentWithTab]),
        themeComp.of(EditorView.theme({}, { dark: isDark })),
      ],
    });
    const v = new EditorView({ state, parent: ref.current });
    viewRef.current = v;
    const { setCursor, setScroll } = useDocs.getState();
    const cancelRestore = restoreViewState(v, doc.cursor, doc.scrollTop, docId);
    const stopTracking = trackScroll(v, docId, (top) => setScroll(docId, top));
    return () => {
      cancelRestore();
      stopTracking();
      // An inactive tab is unmounted, so this is the only chance to record
      // where it was left.
      const { head } = v.state.selection.main;
      const line = v.state.doc.lineAt(head);
      setCursor(docId, { line: line.number, col: head - line.from + 1 });
      v.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({ effects: themeComp.reconfigure(EditorView.theme({}, { dark: isDark })) });
  }, [isDark]);

  /* Edit / Selection menu events. They bring a hidden source back: the
     panel or the selection they make would not be seen. */
  useEffect(() => bindEditEvents(() => {
    flushSync(() => setShowCode(true));
    return viewRef.current;
  }), []);

  const raw = doc?.raw;
  const path = doc?.path ?? null;
  const pictures = useRef(new Map<string, Promise<string>>()).current;
  const latest = useRef(0);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const to = e.source === frameRef.current?.contentWindow ? e.data?.sparkBookScroll : null;
      if (Array.isArray(to) && to.length === 2 && to.every(Number.isFinite)) keep(docId, "scrolled", to);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [docId]);
  const rebuild = useCallback(async () => {
    if (raw === undefined) return;
    const mine = ++latest.current;
    const page = await bundleHtml(raw, path, pictures, scrolledTo(recall(docId, "scrolled") ?? [0, 0]))
      .catch((e) => ({ html: raw, warnings: [String(e?.message ?? e)] }));
    // An earlier text can take longer, when a file it names is slow to read.
    if (mine !== latest.current) return;
    setSrcDoc(page.html);
    setWarnings(page.warnings);
  }, [raw, path, pictures, docId]);
  const reload = (e: React.MouseEvent) => {
    arrive(e.currentTarget.querySelector("svg"), { rotate: "-360deg" }, "--t-slower");
    pictures.clear();
    void rebuild().then(() => setTurn((n) => n + 1));
  };
  const show = (next: "desktop" | "mobile") => {
    if (next !== device) arrive(frameRef.current, { opacity: 0.3, scale: next === "mobile" ? "1.04" : "0.96" });
    setDevice(next);
  };

  // Once the typing pauses.
  useEffect(() => {
    const t = setTimeout(() => { void rebuild(); }, 180);
    return () => clearTimeout(t);
  }, [rebuild]);

  // Where agents do the editing, they change its files one by one.
  const onlyLook = useContext(OnlyLook);
  useEffect(() => {
    if (!onlyLook || !path) return;
    const folder = path.replace(/[^\\/]+$/, "");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = false;
    let off: (() => void) | undefined;
    void onFileChanged((ev) => {
      if (ev.kind !== "bulk" && !(ev.path !== path && ev.path.startsWith(folder) && PART.test(ev.path))) return;
      clearTimeout(timer);
      timer = setTimeout(() => { pictures.clear(); void rebuild(); }, 400);
    }).then((un) => { if (left) un(); else off = un; });
    return () => { left = true; clearTimeout(timer); off?.(); };
  }, [onlyLook, path, pictures, rebuild]);

  // Another file is shown at once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void rebuild(); }, [path]);

  if (!doc) return null;

  return (
    <div ref={rootRef} className={`html-preview ${showCode ? "html-preview--with-code" : ""}`}>
      <div className="html-preview__toolbar" role="toolbar" aria-label="HTML preview toolbar">
        <Button size="sm" variant="ghost" icon="refresh" onClick={reload} title="Read the page's files again">Reload</Button>
        <Button size="sm" variant={showCode ? "secondary" : "ghost"} icon="split" onClick={() => setShowCode((v) => !v)}>
          {showCode ? "Hide code" : "Show code"}
        </Button>
        <span className="html-preview__divider" />
        <Button size="sm" variant={device === "desktop" ? "secondary" : "ghost"} icon="desktop" aria-pressed={device === "desktop"} aria-label="Desktop" onClick={() => show("desktop")} title="Full width">Desktop</Button>
        <Button size="sm" variant={device === "mobile" ? "secondary" : "ghost"} icon="mobile" aria-pressed={device === "mobile"} aria-label="Mobile" onClick={() => show("mobile")} title="390 pixels wide, as on a phone">Mobile</Button>
        <span className="html-preview__divider" />
        <Button size="sm" variant="ghost" icon="minus" onClick={() => zoomBy(-0.1)} title="Zoom out" />
        <Button size="sm" variant="ghost" className="html-preview__zoom" onClick={() => setZoom(1)} title="Back to 100%">{Math.round(zoom * 100)}%</Button>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => zoomBy(0.1)} title="Zoom in" />
      </div>

      {warnings.length > 0 && (
        <div className="html-preview__warnings" role="status" aria-live="polite">
          <strong>{warnings.length} warning{warnings.length > 1 ? "s" : ""}:</strong>
          <ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}

      <div className="html-preview__split">
        {/* Hidden, not removed: Edit > Undo needs the source's history. */}
        <div className="html-preview__code" hidden={!showCode}>
          <div ref={ref} className="editor editor--code" style={{ flex: 1, minHeight: 0 }} />
        </div>
        <div className="html-preview__frame-wrap" style={{ zoom: zoom as any }}>
          <iframe
            key={turn}
            ref={frameRef}
            title="HTML preview"
            className={`html-preview__frame ${device === "mobile" ? "html-preview__frame--mobile" : ""}`}
            srcDoc={srcDoc}
            // Never allow-same-origin: a srcdoc frame would share the app's
            // origin, and its scripts could call the host through `parent`.
            sandbox="allow-scripts allow-forms allow-popups"
            loading="eager"
          />
        </div>
      </div>
    </div>
  );
}
