/* ============================================================
   sparkBook · src/editor/SvgEditor/index.tsx
   Interactive vector surface for .svg files.

   • The file is the source of truth (doc.raw). The shapes are read
     from it on every change, and nothing here holds a second copy.
   • An edit splices the file's text, so it changes only what it is
     about. Opening a file never writes to it.
   • The canvas shows the file as a browser would (drawing.ts). Drag
     a shape to move it, or drag beside the shapes to pan.
   • Split shows the file's text under the drawing.
   ============================================================ */
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { useKept } from "@editor/shared/kept";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import {
  BLANK_SVG, appendShape, bringToFront, findNode, moveBy, parseSvg, removeNode, setAttrs, setPaint, setText,
  shapeMarkup, siblingsOf, viewBoxOf, type SvgNode, type SvgShapeKind,
} from "./model";
import { computedPaint, inParentUnits, isShape, type Drawing } from "./drawing";
import { Canvas, useCanvasView, type Move } from "./Canvas";
import { Properties } from "./Properties";
import { SourcePane } from "./SourcePane";
import { useRoom } from "./room";
import { takesText, useUndoKeys } from "./undoKeys";
import "./SvgEditor.css";
import "../editor.css";

const SHAPES: { kind: SvgShapeKind; label: string; icon: string }[] = [
  { kind: "rect", label: "rectangle", icon: "tool-rect" },
  { kind: "circle", label: "circle", icon: "tool-ellipse" },
  { kind: "ellipse", label: "ellipse", icon: "tool-ellipse" },
  { kind: "line", label: "line", icon: "tool-line" },
  { kind: "path", label: "path", icon: "pencil" },
  { kind: "text", label: "text", icon: "tool-text" },
];

export function SvgEditor({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const setRaw = useDocs((s) => s.setRaw);
  const setMode = useDocs((s) => s.setMode);

  const [selectedKey, setSelectedKey] = useKept<string | null>(docId, "shape", "0");
  const [split, setSplit] = useKept(docId, "split", false);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [move, setMove] = useState<Move | null>(null);

  const raw = doc?.raw ?? "";
  // An empty file has nothing to lose, so it can be drawn into.
  const source = raw.trim() ? raw : BLANK_SVG;
  const parsed = useMemo(() => parseSvg(source), [source]);
  const file = parsed.ok ? parsed.doc : null;
  const selected = file && selectedKey ? findNode(file.nodes, selectedKey) : null;
  const view = useCanvasView(docId, file);

  const rootRef = useRef<HTMLDivElement>(null);
  const room = useRoom(rootRef);
  useUndoKeys(rootRef, docId);

  /** The one way this surface writes, called only from what the user does. */
  const edit = useCallback((next: string, run?: string) => setRaw(docId, next, run), [docId, setRaw]);

  const addShape = (kind: SvgShapeKind) => {
    if (!file) return;
    edit(appendShape(source, file, shapeMarkup(kind, viewBoxOf(file.attrs))));
    setSelectedKey(String(file.nodes.length));
  };

  const deleteSelected = () => {
    if (!selected) return;
    edit(removeNode(source, selected.at));
    setSelectedKey(null);
  };

  const raiseSelected = () => {
    if (!file || !selected) return;
    edit(bringToFront(source, file, selected));
    const parent = selected.key.slice(0, selected.key.lastIndexOf(".") + 1);
    setSelectedKey(`${parent}${siblingsOf(file, selected.key).length - 1}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || takesText(e.target) || !file || !selected) return;
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
    else if (e.key === "Escape") setSelectedKey(null);
    else if (way && drawing) {
      // One unit, or what is close to it in an icon or a plan.
      const { w, h } = viewBoxOf(file.attrs);
      const unit = 10 ** Math.round(Math.log10(Math.max(w, h) / 500)) * (e.shiftKey ? 10 : 1);
      const by = inParentUnits(drawing, selected, way[0] * unit * view.zoom, way[1] * unit * view.zoom);
      const attrs = by && moveBy(selected, ...by);
      if (attrs) edit(setAttrs(source, selected.at, attrs), `move ${selected.key}`);
    } else return;
    e.preventDefault();
  };

  if (!doc) return null;

  return (
    <div ref={rootRef} className="svg-editor" data-room={room} data-takes-keys={!split || undefined} tabIndex={0}
      onKeyDown={onKeyDown}>
      <div className="svg-editor__toolbar" role="toolbar" aria-label="SVG toolbar">
        <div className="svg-editor__group">
          <Button size="sm" icon="tool-cursor" aria-label="Select" aria-pressed
            title="Select: click a shape, drag it to move it" onClick={() => rootRef.current?.focus()} />
          {SHAPES.map(({ kind, label, icon }) => (
            <Button key={kind} size="sm" variant="ghost" icon={icon} data-shape={kind} disabled={!file}
              aria-label={`Add ${label}`} title={`Add ${label}`} onClick={() => addShape(kind)} />
          ))}
        </div>
        <div className="svg-editor__sep" aria-hidden />
        <Button size="sm" variant="ghost" icon="trash" aria-label="Delete shape" title="Delete the selected shape (Delete)"
          disabled={!selected} onClick={deleteSelected} />
        <span className="svg-editor__spacer" aria-hidden />
        <div className="svg-editor__group">
          <Button size="sm" variant="ghost" icon="minus" aria-label="Zoom out" title="Zoom out"
            disabled={!file} onClick={() => view.step(-1)} />
          <span className="svg-editor__zoom">{Math.round(view.zoom * 100)}%</span>
          <Button size="sm" variant="ghost" icon="plus" aria-label="Zoom in" title="Zoom in"
            disabled={!file} onClick={() => view.step(1)} />
          <Button size="sm" variant={view.fitted ? "secondary" : "ghost"} title="Fit the drawing to the window"
            disabled={!file} onClick={view.fit}>Fit</Button>
          <Button size="sm" variant={!view.fitted && view.zoom === 1 ? "secondary" : "ghost"} title="Actual size"
            disabled={!file || !view.hasActualSize} onClick={() => view.zoomTo(1)}>1:1</Button>
        </div>
        <div className="svg-editor__sep" aria-hidden />
        <Button size="sm" variant={split ? "secondary" : "ghost"} aria-pressed={split} disabled={!file && !split}
          title="Show the source under the drawing" onClick={() => setSplit((v) => !v)}>Split</Button>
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

      {file && (
        <div className="svg-editor__body">
          <Layers nodes={file.nodes} drawing={drawing} selectedKey={selectedKey} onSelect={setSelectedKey} />

          <Canvas doc={file} view={view} drawing={drawing} onDrawn={setDrawing}
            selectedKey={selected?.key ?? null} onSelect={setSelectedKey} move={move} onMove={setMove}
            onMoved={(node, attrs) => {
              // If the file changed under the drag, `node` is a place in text that is gone.
              if (useDocs.getState().docs[docId]?.raw === raw) edit(setAttrs(source, node.at, attrs));
            }} />

          <Properties doc={file} node={selected} element={selected ? drawing?.elements.get(selected.key) : undefined}
            moving={move && move.key === selected?.key ? move.attrs : {}}
            onAttrs={(attrs) => { if (selected) edit(setAttrs(source, selected.at, attrs), `${Object.keys(attrs)} ${selected.key}`); }}
            onPaint={(name, value) => { if (selected) edit(setPaint(source, file, selected, name, value), `${name} ${selected.key}`); }}
            onText={(text) => { if (selected) edit(setText(source, selected.at, text), `text ${selected.key}`); }}
            onViewBox={(viewBox) => edit(setAttrs(source, file.at, { viewBox }), "viewBox")}
            onRaise={raiseSelected} />
        </div>
      )}

      {split && <SourcePane docId={docId} />}
    </div>
  );
}

/** Kept out of the renders of a drag: a swatch asks the browser for a
    colour, and a file can have thousands of layers. */
const Layers = memo(function Layers({ nodes, drawing, selectedKey, onSelect }: {
  nodes: SvgNode[];
  drawing: Drawing | null;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <aside className="svg-editor__layers">
      <h3>Layers</h3>
      <ul>
        {nodes.map((n) => {
          const el = drawing?.elements.get(n.key);
          return (
            <li key={n.key}>
              <button type="button"
                className={`svg-editor__layer ${selectedKey === n.key ? "is-selected" : ""}`}
                aria-pressed={selectedKey === n.key}
                onClick={() => onSelect(n.key)}>
                <span>{n.element.tagName}</span>
                <small>{n.attrs.id}</small>
                {isShape(el) && <i style={{ backgroundColor: computedPaint(el, "fill") }} aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="svg-editor__hint">
        {nodes.length === 0
          ? "No shapes yet. Add one from the toolbar."
          : "Drag a shape or press the arrow keys to move it. Drag beside the shapes to pan. Ctrl+wheel zooms."}
      </p>
    </aside>
  );
});
