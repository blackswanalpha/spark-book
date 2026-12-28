/* ============================================================
   sparkBook · src/editor/SvgEditor/index.tsx
   Interactive vector surface for .svg files.

   Principles:
   • File is source of truth (doc.raw). The shapes are read from
     it on every change, and nothing here holds a second copy.
   • An edit splices the file's text, so it changes only what it
     is about. Opening a file never writes to it.
   • Pan (drag canvas) + zoom (wheel / buttons).
   • Tools: select, rect, circle, ellipse, line, path, text.
   • Direct manipulation: drag to move; handles to resize;
     props panel edits fill/stroke/opacity/etc.
   • Layers list for selection & delete/reorder.
   • Code toggle shows raw SVG in CodeMirror (read/edit).
   • No server: all ops in renderer, host only sees bytes
     on save.

   Markup outside the shape model (defs, images, …) is drawn
   from a copy with everything that could run taken out.
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { html as xmlLang } from "@codemirror/lang-html";
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching, HighlightStyle } from "@codemirror/language";
import { tagExtension } from "../CodeEditor/highlightBridge";
import { useDocs } from "@store/documents";
import { useTheme } from "@theme/ThemeProvider";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import {
  BLANK_SVG, appendShape, bringToFront, findNode, moveBy, parseSvg, removeNode, setAttrs, setText,
  shapeMarkup, siblingsOf, userUnits, type SvgNode, type SvgShapeKind,
} from "./model";
import { drawableCopy } from "./drawable";
import { useUndoKeys } from "./undoKeys";
import "./SvgEditor.css";
import "../editor.css";

type Tool = "select" | SvgShapeKind;

/** Where to draw the selection frame, or null when that takes layout to know. */
function bboxOf(n: SvgNode): { x: number; y: number; w: number; h: number } | null {
  const v = (name: string) => userUnits(n.attrs[name]);
  const box = (() => {
    switch (n.kind) {
      case "rect": return { x: v("x"), y: v("y"), w: v("width"), h: v("height") };
      case "circle": return { x: v("cx") - v("r"), y: v("cy") - v("r"), w: v("r") * 2, h: v("r") * 2 };
      case "ellipse": return { x: v("cx") - v("rx"), y: v("cy") - v("ry"), w: v("rx") * 2, h: v("ry") * 2 };
      case "line": return {
        x: Math.min(v("x1"), v("x2")), y: Math.min(v("y1"), v("y2")),
        w: Math.abs(v("x2") - v("x1")) || 2, h: Math.abs(v("y2") - v("y1")) || 2,
      };
      case "text": return { x: v("x"), y: v("y") - 18, w: 120, h: 24 };
      case "path": return { x: 80, y: 80, w: 220, h: 120 }; // approximate fallback
      default: return null;
    }
  })();
  return box && Object.values(box).every(Number.isFinite) ? box : null;
}

export function SvgEditor({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const setRaw = useDocs((s) => s.setRaw);
  const setMode = useDocs((s) => s.setMode);

  const [tool, setTool] = useState<Tool>("select");
  const [selectedKey, setSelectedKey] = useState<string | null>("0");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showCode, setShowCode] = useState(false);
  /** The file's text as it would be if the drag under way ended now. */
  const [dragged, setDragged] = useState<string | null>(null);

  const raw = doc?.raw ?? "";
  // An empty file has nothing to lose, so it can be drawn into.
  const source = raw.trim() ? raw : BLANK_SVG;
  const shown = dragged ?? source;
  const parsed = useMemo(() => parseSvg(shown), [shown]);
  const drawing = parsed.ok ? parsed.doc : null;
  const selected = drawing && selectedKey ? findNode(drawing.nodes, selectedKey) : null;

  const rootRef = useRef<HTMLDivElement>(null);
  useUndoKeys(rootRef, docId);

  /** The one way this surface writes, called only from what the user does. */
  const edit = useCallback((next: string) => setRaw(docId, next), [docId, setRaw]);

  const updateSelected = (patch: Record<string, string>) => {
    if (selected) edit(setAttrs(source, selected.at, patch));
  };

  const addShape = (kind: SvgShapeKind, overrides?: Record<string, string>) => {
    if (!drawing) return;
    edit(appendShape(source, drawing, shapeMarkup(kind, overrides)));
    setSelectedKey(String(drawing.nodes.length));
    setTool("select");
  };

  const deleteSelected = () => {
    if (!selected) return;
    edit(removeNode(source, selected.at));
    setSelectedKey(null);
  };

  const raiseSelected = () => {
    if (!drawing || !selected) return;
    edit(bringToFront(source, drawing, selected));
    const parent = selected.key.slice(0, selected.key.lastIndexOf(".") + 1);
    setSelectedKey(`${parent}${siblingsOf(drawing, selected.key).length - 1}`);
  };

  const svgRef = useRef<SVGSVGElement>(null);
  const stopDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDragRef.current?.(), []);

  const onPointerDown = (e: React.PointerEvent, key: string) => {
    e.stopPropagation();
    setSelectedKey(key);
    const node = drawing && findNode(drawing.nodes, key);
    if (!node) return;
    const startX = e.clientX, startY = e.clientY;
    let next: string | null = null;
    const move = (ev: PointerEvent) => {
      const patch = moveBy(node, (ev.clientX - startX) / zoom, (ev.clientY - startY) / zoom);
      next = patch && setAttrs(source, node.at, patch);
      setDragged(next);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      stopDragRef.current = null;
      setDragged(null);
    };
    // Written once, on release, so a drag is one step to undo. If the file
    // changed under the drag, `next` was cut from text that is gone.
    const up = () => {
      stop();
      if (next !== null && useDocs.getState().docs[docId]?.raw === raw) edit(next);
    };
    stopDragRef.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
  };

  // viewBox from doc attrs
  const viewBox = drawing?.attrs.viewBox ?? "0 0 800 600";
  const vb = useMemo(() => {
    const parts = viewBox.split(/\s+|,/).map(Number);
    return { x: parts[0]??0, y: parts[1]??0, w: parts[2]??800, h: parts[3]??600 };
  }, [viewBox]);

  // CodeMirror for raw toggle
  const codeRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment()).current;
  const { isDark } = useTheme();

  useEffect(() => {
    if (!showCode || !codeRef.current || !doc) return;
    // CodeMirror splits on every kind of line end and joins with "\n". Told
    // which one the file uses, it gives back the text it was handed.
    const crlf = doc.raw.includes("\r\n") && !/(^|[^\r])\n/.test(doc.raw);
    const state = EditorState.create({
      doc: doc.raw,
      extensions: [
        EditorState.lineSeparator.of(crlf ? "\r\n" : "\n"),
        lineNumbers(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        xmlLang(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        syntaxHighlighting(HighlightStyle.define([
          { tag: tagExtension.tagName, color: "var(--syn-tag)" },
          { tag: tagExtension.attributeName, color: "var(--syn-attr)" },
          { tag: tagExtension.string, color: "var(--syn-string)" },
          { tag: tagExtension.comment, color: "var(--syn-comment)", fontStyle: "italic" },
        ])),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        themeComp.of(EditorView.theme({}, { dark: isDark })),
        EditorView.updateListener.of((v) => { if (v.docChanged) setRaw(docId, v.state.sliceDoc()); }),
      ],
    });
    const v = new EditorView({ state, parent: codeRef.current });
    viewRef.current = v;
    return () => { v.destroy(); viewRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCode, docId]);

  /* The canvas, undo and Revert File write to the store, not to the pane. */
  useEffect(() => {
    const v = viewRef.current;
    if (!v || v.state.sliceDoc() === raw) return;
    const insert = v.state.toText(raw);
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert },
      selection: { anchor: Math.min(v.state.selection.main.anchor, insert.length) },
    });
  }, [raw]);

  /* -- Theme swap --------------------------------------------
     The compartment was created with the boot value and never
     reconfigured, so switching theme with the code pane open left
     CodeMirror painting the previous mode's selection and gutter. */
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeComp.reconfigure(EditorView.theme({}, { dark: isDark })),
    });
  }, [isDark, themeComp]);

  // Canvas click to place shape
  const onCanvasClick = (e: React.MouseEvent) => {
    if (tool === "select") {
      // click on empty clears selection
      if (e.target === e.currentTarget || (e.target as Element).tagName?.toLowerCase() === "svg") {
        setSelectedKey(null);
      }
      return;
    }
    // place new shape at click position in SVG coords
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const at = (dx: number) => String(Math.round(vb.x + (e.clientX - rect.left) / zoom + dx));
    const down = (dy: number) => String(Math.round(vb.y + (e.clientY - rect.top) / zoom + dy));
    const overrides: Record<string,string> = {};
    if (tool === "rect") { overrides.x = at(-80); overrides.y = down(-50); }
    if (tool === "circle" || tool === "ellipse") { overrides.cx = at(0); overrides.cy = down(0); }
    if (tool === "text") { overrides.x = at(0); overrides.y = down(0); }
    if (tool === "line") { overrides.x1 = at(-60); overrides.y1 = down(0); overrides.x2 = at(60); overrides.y2 = down(0); }
    addShape(tool, overrides);
  };

  if (!doc) return null;

  return (
    <div ref={rootRef} className="svg-editor" tabIndex={0}>
      <div className="svg-editor__toolbar" role="toolbar" aria-label="SVG toolbar">
        <Button size="sm" variant={tool==="select"?"secondary":"ghost"} icon="search" onClick={() => setTool("select")} title="Select (V)">Select</Button>
        <span style={{ width: 8 }} />
        <Button size="sm" variant="ghost" onClick={() => addShape("rect")} disabled={!drawing} title="Add rectangle">Rect</Button>
        <Button size="sm" variant="ghost" onClick={() => addShape("circle")} disabled={!drawing} title="Add circle">Circle</Button>
        <Button size="sm" variant="ghost" onClick={() => addShape("ellipse")} disabled={!drawing} title="Add ellipse">Ellipse</Button>
        <Button size="sm" variant="ghost" onClick={() => addShape("line")} disabled={!drawing} title="Add line">Line</Button>
        <Button size="sm" variant="ghost" onClick={() => addShape("path")} disabled={!drawing} title="Add path">Path</Button>
        <Button size="sm" variant="ghost" onClick={() => addShape("text")} disabled={!drawing} title="Add text">Text</Button>
        <span style={{ flex: 1 }} />
        <Button size="sm" variant={showCode?"secondary":"ghost"} icon="code" onClick={() => setShowCode(v=>!v)} disabled={!drawing && !showCode}>{showCode ? "Hide code" : "Code"}</Button>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => setZoom(z=>Math.min(3, +(z+0.1).toFixed(2)))}>Zoom +</Button>
        <Button size="sm" variant="ghost" icon="minus" onClick={() => setZoom(z=>Math.max(0.25, +(z-0.1).toFixed(2)))}>Zoom −</Button>
        <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36, textAlign:"center" }}>{Math.round(zoom*100)}%</span>
        <Button size="sm" variant="ghost" onClick={() => { setZoom(1); setPan({x:0,y:0}); }}>Reset</Button>
        <Button size="sm" variant="ghost" icon="close" onClick={deleteSelected} disabled={!selected} title="Delete selected">Delete</Button>
      </div>

      {!parsed.ok && (
        <div className="svg-editor__notice" role="alert">
          <Icon name="alert" size={24} />
          <p>
            {parsed.reason === "malformed"
              ? "This SVG has a markup error, so it cannot be drawn. Your text is kept as it is."
              : "This file has no <svg> element to draw. It has not been changed."}
          </p>
          <Button size="sm" onClick={() => setMode(docId, "code")}>Open as code</Button>
        </div>
      )}

      {drawing && <div className="svg-editor__body">
        <div className="svg-editor__layers">
          <h3>Layers</h3>
          <ul>
            {drawing.nodes.map(n => (
              <li key={n.key}
                  className={`svg-editor__layer ${selectedKey===n.key?"is-selected":""}`}
                  onClick={() => setSelectedKey(n.key)}>
                <span>{n.element.tagName}</span>
                <small>{n.attrs.id?.slice(0,10)}</small>
                <span style={{ flex:1 }} />
                <span style={{ width:10, height:10, borderRadius:2, background: n.attrs.fill ?? "var(--border)", border:"1px solid var(--border)" }} />
              </li>
            ))}
            {drawing.nodes.length===0 && <li className="svg-editor__hint">No shapes yet. Use the toolbar to add one.</li>}
          </ul>
          <div className="svg-editor__divider" />
          <div className="svg-editor__hint">Tip: click canvas to place, drag shapes to move, edit props on the right. Pan: drag background.</div>
        </div>

        <div className="svg-editor__canvas-wrap"
             onPointerDown={(e)=>{
               if (tool!=="select") return;
               if ((e.target as HTMLElement).closest("svg")) return;
               const start = { x: e.clientX - pan.x, y: e.clientY - pan.y };
               const mv=(ev:PointerEvent)=> setPan({ x: ev.clientX - start.x, y: ev.clientY - start.y });
               const up=()=>{ window.removeEventListener("pointermove",mv); window.removeEventListener("pointerup",up); };
               window.addEventListener("pointermove",mv); window.addEventListener("pointerup",up);
             }}
             onClick={onCanvasClick}
        >
          <div className="svg-editor__canvas" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center" }}>
            <svg
              ref={svgRef}
              viewBox={viewBox}
              width={vb.w}
              height={vb.h}
              xmlns="http://www.w3.org/2000/svg"
              style={{ width: vb.w, height: vb.h }}
            >
              {drawing.nodes.map(n => renderNode(n, shown, selectedKey, onPointerDown))}
              {/* selection bbox */}
              {selected && (() => {
                const bb = bboxOf(selected);
                if (!bb) return null;
                return (
                  <g className="svg-editor__selection" pointerEvents="none" transform={selected.attrs.transform}>
                    <rect x={bb.x-2} y={bb.y-2} width={bb.w+4} height={bb.h+4} />
                    <circle className="svg-editor__handle" cx={bb.x+bb.w} cy={bb.y+bb.h} r={5} pointerEvents="all" />
                  </g>
                );
              })()}
            </svg>
          </div>
        </div>

        <div className="svg-editor__props">
          <h3>Properties</h3>
          {!selected ? (
            <div className="svg-editor__hint">Select a shape to edit its properties. Canvas size: {viewBox}</div>
          ) : (
            <>
              <div className="svg-editor__field">
                <label>Kind</label>
                <span style={{ fontSize: 12, color:"var(--text)" }}>{selected.element.tagName} {selected.attrs.id}</span>
              </div>
              {/* geometry */}
              {(selected.kind==="rect") && (
                <div className="svg-editor__row">
                  <div className="svg-editor__field"><label>X</label><input value={selected.attrs.x ?? ""} onChange={e=>updateSelected({x:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>Y</label><input value={selected.attrs.y ?? ""} onChange={e=>updateSelected({y:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>W</label><input value={selected.attrs.width ?? ""} onChange={e=>updateSelected({width:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>H</label><input value={selected.attrs.height ?? ""} onChange={e=>updateSelected({height:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>RX</label><input value={selected.attrs.rx ?? ""} onChange={e=>updateSelected({rx:e.target.value})} /></div>
                </div>
              )}
              {(selected.kind==="circle") && (
                <div className="svg-editor__row">
                  <div className="svg-editor__field"><label>CX</label><input value={selected.attrs.cx ?? ""} onChange={e=>updateSelected({cx:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>CY</label><input value={selected.attrs.cy ?? ""} onChange={e=>updateSelected({cy:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>R</label><input value={selected.attrs.r ?? ""} onChange={e=>updateSelected({r:e.target.value})} /></div>
                </div>
              )}
              {(selected.kind==="ellipse") && (
                <div className="svg-editor__row">
                  <div className="svg-editor__field"><label>CX</label><input value={selected.attrs.cx ?? ""} onChange={e=>updateSelected({cx:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>CY</label><input value={selected.attrs.cy ?? ""} onChange={e=>updateSelected({cy:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>RX</label><input value={selected.attrs.rx ?? ""} onChange={e=>updateSelected({rx:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>RY</label><input value={selected.attrs.ry ?? ""} onChange={e=>updateSelected({ry:e.target.value})} /></div>
                </div>
              )}
              {(selected.kind==="line") && (
                <div className="svg-editor__row">
                  <div className="svg-editor__field"><label>X1</label><input value={selected.attrs.x1 ?? ""} onChange={e=>updateSelected({x1:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>Y1</label><input value={selected.attrs.y1 ?? ""} onChange={e=>updateSelected({y1:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>X2</label><input value={selected.attrs.x2 ?? ""} onChange={e=>updateSelected({x2:e.target.value})} /></div>
                  <div className="svg-editor__field"><label>Y2</label><input value={selected.attrs.y2 ?? ""} onChange={e=>updateSelected({y2:e.target.value})} /></div>
                </div>
              )}
              {(selected.kind==="path") && (
                <div className="svg-editor__field"><label>D</label><input value={selected.attrs.d ?? ""} onChange={e=>updateSelected({d:e.target.value})} /></div>
              )}
              {(selected.kind==="text") && (
                <>
                  <div className="svg-editor__row">
                    <div className="svg-editor__field"><label>X</label><input value={selected.attrs.x ?? ""} onChange={e=>updateSelected({x:e.target.value})} /></div>
                    <div className="svg-editor__field"><label>Y</label><input value={selected.attrs.y ?? ""} onChange={e=>updateSelected({y:e.target.value})} /></div>
                  </div>
                  <div className="svg-editor__field"><label>Text</label><input value={selected.text ?? selected.element.textContent ?? ""} disabled={selected.text === null}
                    title={selected.text === null ? "This text has markup inside it. Edit it in the code pane." : undefined}
                    onChange={e=>edit(setText(source, selected.at, e.target.value))} /></div>
                  <div className="svg-editor__field"><label>Font size</label><input value={selected.attrs["font-size"] ?? ""} onChange={e=>updateSelected({"font-size":e.target.value})} placeholder="24" /></div>
                </>
              )}
              <div className="svg-editor__divider" />
              <div className="svg-editor__field"><label>Fill</label><input type="color" value={toColor(selected.attrs.fill)} onChange={e=>updateSelected({fill:e.target.value})} /><input value={selected.attrs.fill ?? ""} onChange={e=>updateSelected({fill:e.target.value})} placeholder="#6c5ce7 or none" /></div>
              <div className="svg-editor__field"><label>Stroke</label><input type="color" value={toColor(selected.attrs.stroke)} onChange={e=>updateSelected({stroke:e.target.value})} /><input value={selected.attrs.stroke ?? ""} onChange={e=>updateSelected({stroke:e.target.value})} placeholder="#2d3436 or none" /></div>
              <div className="svg-editor__row">
                <div className="svg-editor__field"><label>Stroke width</label><input value={selected.attrs["stroke-width"] ?? ""} onChange={e=>updateSelected({"stroke-width":e.target.value})} /></div>
                <div className="svg-editor__field"><label>Opacity</label><input value={selected.attrs.opacity ?? ""} onChange={e=>updateSelected({opacity:e.target.value})} placeholder="1" /></div>
              </div>
              {selected.kind!=="foreign" && selected.attrs.transform !== undefined && (
                <div className="svg-editor__field"><label>Transform</label><input value={selected.attrs.transform ?? ""} onChange={e=>updateSelected({transform:e.target.value})} /></div>
              )}
              <div className="svg-editor__divider" />
              <div style={{ display:"flex", gap: 6 }}>
                <Button size="sm" variant="secondary" onClick={raiseSelected}>Bring to front</Button>
                <Button size="sm" variant="danger" onClick={deleteSelected}>Delete</Button>
              </div>
            </>
          )}
          <div className="svg-editor__divider" />
          <div className="svg-editor__field"><label>Canvas ViewBox</label><input value={drawing.attrs.viewBox ?? ""} onChange={e=> edit(setAttrs(source, drawing.at, { viewBox: e.target.value }))} placeholder="0 0 800 600" /></div>
          <div className="svg-editor__hint">Saved to file on Ctrl+S. Foreign elements (defs/filters) preserved as raw.</div>
        </div>
      </div>}

      {showCode && (
        <div style={{ borderTop:"1px solid var(--border)", height: 220, minHeight: 120, display:"flex", flexDirection:"column" }}>
          <div style={{ padding:"4px 8px", background:"var(--surface-2)", fontSize:11, color:"var(--text-muted)", borderBottom:"1px solid var(--border)" }}>SVG Source (editable)</div>
          <div ref={codeRef} className="editor editor--code" style={{ flex:1, minHeight:0, overflow:"auto" }} />
        </div>
      )}
    </div>
  );
}

function toColor(v?: string): string {
  if (!v || v==="none" || v==="transparent") return "#000000";
  // simple hex check, else fallback
  if (/^#[0-9a-fA-F]{6}$/.test(v) || /^#[0-9a-fA-F]{3}$/.test(v)) return v.length===4 ? "#" + v.slice(1).split("").map(c=>c+c).join("") : v;
  return "#000000";
}

/** Markup the shape model has no element for. */
function Markup({ node, markup, onPointerDown }: {
  node: SvgNode; markup: string; onPointerDown: (e: React.PointerEvent, key: string) => void;
}) {
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const copy = drawableCopy(node.element);
    ref.current?.replaceChildren(...(copy ? [copy] : []));
    // Every edit parses the file into new elements. The text says whether
    // this one is any different.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markup]);
  return <g ref={ref} onPointerDown={(e) => onPointerDown(e, node.key)} />;
}

function renderNode(n: SvgNode, source: string, selectedKey: string | null, onPointerDown: (e: React.PointerEvent, key: string)=>void): React.ReactNode {
  const common: any = {
    onPointerDown: (e: React.PointerEvent) => onPointerDown(e, n.key),
    style: { cursor: "grab" },
    stroke: n.attrs.stroke,
    fill: n.attrs.fill,
    opacity: n.attrs.opacity,
    transform: n.attrs.transform,
  };
  if (selectedKey === n.key) common.stroke = "var(--accent)";
  const markup = <Markup key={n.key} node={n} markup={source.slice(n.at.start, n.at.end)} onPointerDown={onPointerDown} />;
  switch (n.kind) {
    case "rect":
      return <rect key={n.key} {...common} x={n.attrs.x} y={n.attrs.y} width={n.attrs.width} height={n.attrs.height} rx={n.attrs.rx} strokeWidth={n.attrs["stroke-width"]} />;
    case "circle":
      return <circle key={n.key} {...common} cx={n.attrs.cx} cy={n.attrs.cy} r={n.attrs.r} strokeWidth={n.attrs["stroke-width"]} />;
    case "ellipse":
      return <ellipse key={n.key} {...common} cx={n.attrs.cx} cy={n.attrs.cy} rx={n.attrs.rx} ry={n.attrs.ry} strokeWidth={n.attrs["stroke-width"]} />;
    case "line":
      return <line key={n.key} {...common} x1={n.attrs.x1} y1={n.attrs.y1} x2={n.attrs.x2} y2={n.attrs.y2} strokeWidth={n.attrs["stroke-width"]} />;
    case "path":
      return <path key={n.key} {...common} d={n.attrs.d} strokeWidth={n.attrs["stroke-width"]} />;
    case "text":
      if (n.text === null) return markup;
      return <text key={n.key} {...common} x={n.attrs.x} y={n.attrs.y} fontSize={n.attrs["font-size"]} fontFamily={n.attrs["font-family"]} fill={n.attrs.fill ?? "#000"} stroke="none">{n.text}</text>;
    case "g":
      return <g key={n.key} id={n.attrs.id} transform={n.attrs.transform} onPointerDown={(e)=>onPointerDown(e,n.key)}>{n.children.map(c=> renderNode(c, source, selectedKey, onPointerDown))}</g>;
    case "foreign":
      return markup;
  }
}
