/* ============================================================
   sparkBook · src/editor/SvgEditor/Properties.tsx
   The selected shape's attributes, and the size of the drawing.
   ============================================================ */
import { useId, type ReactNode } from "react";
import { Button } from "@ui/Button";
import { isHex, longHex } from "./ColorField";
import { computedPaint, isShape } from "./drawing";
import { paintOf, viewBoxOf, type SvgDoc, type SvgNode } from "./model";

/** What places a shape and gives it its size, with the name shown for it. */
const GEOMETRY: Partial<Record<SvgNode["kind"], [attr: string, label: string][]>> = {
  rect: [["x", "X"], ["y", "Y"], ["width", "Width"], ["height", "Height"], ["rx", "Radius"]],
  circle: [["cx", "Center X"], ["cy", "Center Y"], ["r", "Radius"]],
  ellipse: [["cx", "Center X"], ["cy", "Center Y"], ["rx", "Radius X"], ["ry", "Radius Y"]],
  line: [["x1", "X1"], ["y1", "Y1"], ["x2", "X2"], ["y2", "Y2"]],
  text: [["x", "X"], ["y", "Y"]],
};

const PAINT_NAMES = ["fill", "stroke"] as const;

function Field({ label, wide, children }: { label: string; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`svg-editor__field ${wide ? "svg-editor__field--wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

export function Properties({ doc, node, element, moving, onAttrs, onPaint, onText, onViewBox, onRaise }: {
  doc: SvgDoc;
  node: SvgNode | null;
  /** What is drawn for `node`. */
  element: SVGElement | undefined;
  /** Attributes a drag has changed but not written yet. */
  moving: Record<string, string>;
  onAttrs: (attrs: Record<string, string>) => void;
  onPaint: (name: string, value: string) => void;
  onText: (text: string) => void;
  onViewBox: (viewBox: string) => void;
  onRaise: () => void;
}) {
  const attrs = { ...node?.attrs, ...moving };
  const shown = viewBoxOf(doc.attrs);

  const text = (label: string, value: string, onChange: (value: string) => void, more: { wide?: boolean; placeholder?: string } = {}) => (
    <Field key={label} label={label} wide={more.wide}>
      {(id) => <input id={id} value={value} placeholder={more.placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
  const paint = (name: string, label: string) => text(label, paintOf(node!, name), (v) => onPaint(name, v), {
    placeholder: computedPaint(element, name),
  });

  return (
    <aside className="svg-editor__props">
      <h3>Properties</h3>
      {!node ? (
        <p className="svg-editor__hint">Select a shape to change it.</p>
      ) : (
        <>
          <p className="svg-editor__what">{node.element.tagName} <span>{node.attrs.id}</span></p>
          <div className="svg-editor__fields">
            {GEOMETRY[node.kind]?.map(([attr, label]) => text(label, attrs[attr] ?? "", (v) => onAttrs({ [attr]: v }), { placeholder: attr === "rx" ? "auto" : "0" }))}
            {node.kind === "path" && text("Path data", attrs.d ?? "", (d) => onAttrs({ d }), { wide: true })}
            {node.kind === "text" && (
              <>
                <Field label="Text" wide>
                  {(id) => (
                    <input id={id} value={node.text ?? node.element.textContent ?? ""} disabled={node.text === null}
                      title={node.text === null ? "This text has markup inside it. Edit it in the source." : undefined}
                      onChange={(e) => onText(e.target.value)} />
                  )}
                </Field>
                {paint("font-size", "Font size")}
              </>
            )}
            {node.kind !== "foreign" && attrs.transform !== undefined
              && text("Transform", attrs.transform, (transform) => onAttrs({ transform }), { wide: true })}
          </div>

          {(node.kind !== "foreign" || isShape(element)) && (
            <>
              <div className="svg-editor__divider" />
              <div className="svg-editor__fields">
                {PAINT_NAMES.map((name) => {
                  const label = name === "fill" ? "Fill" : "Stroke";
                  const own = paintOf(node, name);
                  const seen = isHex(own) ? own : computedPaint(element, name);
                  return (
                    <Field key={name} label={label} wide>
                      {(id) => (
                        <div className="svg-editor__color">
                          <input type="color" aria-label={`Pick a ${name} color`} value={isHex(seen) ? longHex(seen) : "#000000"}
                            data-empty={!isHex(seen) || undefined} onChange={(e) => onPaint(name, e.target.value)} />
                          <input id={id} value={own} placeholder={seen || "none"} spellCheck={false}
                            onChange={(e) => onPaint(name, e.target.value)} />
                        </div>
                      )}
                    </Field>
                  );
                })}
                {paint("stroke-width", "Stroke width")}
                {paint("opacity", "Opacity")}
              </div>
              <Button size="sm" onClick={onRaise}>Bring to front</Button>
            </>
          )}
        </>
      )}
      <div className="svg-editor__divider" />
      <div className="svg-editor__fields">
        {text("Drawing area", doc.attrs.viewBox ?? "", onViewBox, {
          wide: true, placeholder: `${shown.x} ${shown.y} ${shown.w} ${shown.h}`,
        })}
      </div>
    </aside>
  );
}
