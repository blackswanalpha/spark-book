/* sparkBook · SvgEditor.test.tsx
   The file is the drawing: opening never writes, and an edit changes the
   markup it is about and nothing else. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { EditorView } from "@codemirror/view";

vi.mock("@theme/ThemeProvider", () => ({ useTheme: () => ({ isDark: false }) }));
vi.mock("@bridge/commands", () => ({}));

/* jsdom's PointerEvent support varies by version; a MouseEvent carries
   the coordinates these handlers read. */
class FakePointerEvent extends MouseEvent {}
vi.stubGlobal("PointerEvent", FakePointerEvent);

import { useDocs } from "@store/documents";
import { SvgEditor } from "./index";

/** Everything the shape model has no place for, next to shapes it does. */
const RICH = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- drawn by hand -->
<svg xmlns='http://www.w3.org/2000/svg'
     viewBox="0 0 200 100">
  <title>A &amp; B</title>
  loose text
  <rect x="1" y="2" width="30" height="40" fill="#111111"><animate attributeName="x" to="9"/></rect>
  <!-- <rect x="0"/> -->
  <g id="grp" class="k"><circle cx="5" cy="6" r="7" style="opacity:.5"/><text x="1" y="1">Hi <tspan>there</tspan></text></g>
</svg>
<!-- after -->
`;

const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${inner}</svg>`;

function open(raw: string, name = "a.svg"): string {
  const id = useDocs.getState().open({ name, path: `/${name}`, mode: "svg", raw });
  render(<SvgEditor docId={id} />);
  return id;
}

const docOf = (id: string) => useDocs.getState().docs[id];
const rawOf = (id: string) => docOf(id).raw;
const canvas = () => document.querySelector(".svg-editor__canvas svg") as SVGSVGElement;
const shape = (sel: string) => canvas().querySelector(sel) as Element;
const layers = () => [...document.querySelectorAll<HTMLElement>(".svg-editor__layer")];

/** The property input under the heading `label`. */
function field(label: string): HTMLInputElement {
  const box = [...document.querySelectorAll(".svg-editor__field")]
    .find((f) => f.querySelector("label")?.textContent === label);
  const inputs = box?.querySelectorAll("input");
  if (!inputs?.length) throw new Error(`no field ${label}`);
  return inputs[inputs.length - 1];
}

function drag(el: Element, dx: number, dy: number) {
  fireEvent.pointerDown(el, { clientX: 50, clientY: 50 });
  fireEvent.pointerMove(window, { clientX: 50 + dx / 2, clientY: 50 + dy / 2 });
  fireEvent.pointerMove(window, { clientX: 50 + dx, clientY: 50 + dy });
  fireEvent.pointerUp(window, { clientX: 50 + dx, clientY: 50 + dy });
}

function codePane(): EditorView {
  const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement);
  if (!view) throw new Error("code pane is not open");
  return view;
}

beforeEach(() => {
  cleanup();
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
});

describe("opening", () => {
  it("leaves an SVG file exactly as it was", () => {
    const id = open(RICH);
    expect(docOf(id)).toMatchObject({ raw: RICH, dirty: false });
    expect(shape("rect")).toBeTruthy();
  });

  it.each([
    ["source code", "const a = 1 < 2;\n"],
    ["another XML root", "<note><to>me</to></note>"],
    ["markup cut off half way", '<svg xmlns="http://www.w3.org/2000/svg"><rect x="1"/>'],
  ])("shows %s read-only and never writes it", (_name, raw) => {
    const id = open(raw);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rect" }));
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
  });

  it("lets an empty file be drawn into", () => {
    const id = open("");
    expect(docOf(id).dirty).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Circle" }));
    expect(new DOMParser().parseFromString(rawOf(id), "image/svg+xml").querySelectorAll("svg > circle")).toHaveLength(1);
  });
});

describe("editing", () => {
  it("changes one attribute and nothing else in the file", () => {
    const id = open(RICH);
    fireEvent.click(layers()[1]);
    fireEvent.change(field("Fill"), { target: { value: "#abc" } });
    expect(rawOf(id)).toBe(RICH.replace("#111111", "#abc"));
  });

  it("writes a new attribute value escaped", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(layers()[0]);
    fireEvent.change(field("Fill"), { target: { value: 'a"<&' } });
    expect(rawOf(id)).toBe(svg('<rect x="1" fill="a&quot;&lt;&amp;"/>'));
    expect(field("Fill").value).toBe('a"<&');
  });

  it("changes a shape inside a group in place", () => {
    const id = open(svg('<g><rect x="1" fill="red"/></g>'));
    fireEvent.pointerDown(shape("rect"));
    fireEvent.pointerUp(window);
    fireEvent.change(field("Fill"), { target: { value: "blue" } });
    expect(rawOf(id)).toBe(svg('<g><rect x="1" fill="blue"/></g>'));
  });

  it("edits plain text, and leaves text with markup inside alone", () => {
    const id = open(svg('<text x="1" y="1">a &lt; b</text><text>Hi <tspan>there</tspan></text>'));
    fireEvent.click(layers()[0]);
    expect(field("Text").value).toBe("a < b");
    fireEvent.change(field("Text"), { target: { value: "c & d" } });
    expect(rawOf(id)).toBe(svg('<text x="1" y="1">c &amp; d</text><text>Hi <tspan>there</tspan></text>'));
    fireEvent.click(layers()[1]);
    expect(field("Text").disabled).toBe(true);
    expect(canvas().textContent).toContain("Hi there");
  });

  it("adds, raises and deletes shapes without touching their neighbours", () => {
    const id = open(svg("\n  <title>t</title>\n  <rect x='1'/>\n  <circle r='2'/>\n"));
    fireEvent.click(layers()[1]);
    fireEvent.click(screen.getByRole("button", { name: "Bring to front" }));
    expect(rawOf(id)).toBe(svg("\n  <title>t</title>\n  <circle r='2'/>\n  <rect x='1'/>\n"));
    fireEvent.click(screen.getByTitle("Delete selected"));
    expect(rawOf(id)).toBe(svg("\n  <title>t</title>\n  <circle r='2'/>\n"));
    fireEvent.click(screen.getByRole("button", { name: "Line" }));
    expect(rawOf(id)).toMatch(/<title>t<\/title>\n {2}<circle r='2'\/>\n {2}<line [^>]*\/>\n<\/svg>$/);
  });

  it("adds to an empty, self-closed drawing", () => {
    const id = open('<svg xmlns="http://www.w3.org/2000/svg" />');
    fireEvent.click(screen.getByRole("button", { name: "Rect" }));
    expect(new DOMParser().parseFromString(rawOf(id), "image/svg+xml").querySelectorAll("svg > rect")).toHaveLength(1);
  });
});

describe("undo", () => {
  it("returns to the file as it was, with redo still there", () => {
    const id = open(RICH);
    fireEvent.click(screen.getByRole("button", { name: "Rect" }));
    act(() => { useDocs.getState().undo(id); });
    expect(rawOf(id)).toBe(RICH);
    act(() => { useDocs.getState().redo(id); });
    expect(rawOf(id)).not.toBe(RICH);
  });

  it("answers Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y on the canvas", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Circle" }));
    const edited = rawOf(id);
    fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
    fireEvent.keyDown(canvas(), { key: "Z", ctrlKey: true, shiftKey: true });
    expect(rawOf(id)).toBe(edited);
    fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
    fireEvent.keyDown(canvas(), { key: "y", ctrlKey: true });
    expect(rawOf(id)).toBe(edited);
  });

  it("answers Ctrl+Z after Delete has disabled itself and dropped focus", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByTitle("Delete selected"));
    expect(rawOf(id)).toBe(svg(""));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
  });

  it("leaves Ctrl+Z to a field that has focus", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Circle" }));
    const edited = rawOf(id);
    fireEvent.keyDown(field("Fill"), { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(edited);
  });
});

describe("the code pane", () => {
  it("shows edits made on the canvas", () => {
    const id = open(svg('<rect x="1" fill="red"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    fireEvent.click(layers()[0]);
    fireEvent.change(field("Fill"), { target: { value: "blue" } });
    expect(codePane().state.doc.toString()).toBe(rawOf(id));
  });

  it("keeps what is typed, character for character", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    const at = rawOf(id).indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: "\n\n   <!-- mine -->  " } }); });
    expect(rawOf(id)).toBe(svg('\n\n   <!-- mine -->  <rect x="1"/>'));
  });

  it("stays open, and keeps the text, while the markup is half typed", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    const at = rawOf(id).indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: "<circ" } }); });
    expect(rawOf(id)).toBe(svg('<circ<rect x="1"/>'));
    expect(screen.getByRole("alert")).toBeTruthy();
    act(() => { codePane().dispatch({ changes: { from: at + 5, insert: 'le r="4"/>' } }); });
    expect(shape("circle")).toBeTruthy();
  });

  it("keeps Windows line endings", () => {
    const raw = svg('\r\n<rect x="1"/>\r\n');
    const id = open(raw);
    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
    const at = codePane().state.doc.toString().indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: " " } }); });
    expect(rawOf(id)).toBe(svg('\r\n <rect x="1"/>\r\n'));
    act(() => { useDocs.getState().undo(id); });
    expect(rawOf(id)).toBe(raw);
  });
});

describe("dragging", () => {
  it("counts a missing coordinate as zero", () => {
    const id = open(svg('<rect width="10" height="10"/>'));
    drag(shape("rect"), 12, 8);
    expect(rawOf(id)).toBe(svg('<rect width="10" height="10" x="12" y="8"/>'));
  });

  it("keeps px on a px coordinate", () => {
    const id = open(svg('<rect x="5px" y="-1.5"/>'));
    drag(shape("rect"), 4, 4);
    expect(rawOf(id)).toBe(svg('<rect x="9px" y="2.5"/>'));
  });

  it("moves a shape placed in other units without rewriting them", () => {
    const id = open(svg('<rect x="10%" y="2em" width="5"/>'));
    drag(shape("rect"), 12, 8);
    expect(rawOf(id)).toBe(svg('<rect x="10%" y="2em" width="5" transform="translate(12 8)"/>'));
    expect(shape("rect").getAttribute("transform")).toBe("translate(12 8)");
  });

  it("adds to a path's transform, and again from where it was left", () => {
    const id = open(svg('<path d="M0 0L9 9" transform="rotate(30) scale(2)"/>'));
    drag(shape("path"), 10, 5);
    expect(rawOf(id)).toBe(svg('<path d="M0 0L9 9" transform="translate(10 5) rotate(30) scale(2)"/>'));
    drag(shape("path"), 1, -10);
    expect(rawOf(id)).toBe(svg('<path d="M0 0L9 9" transform="translate(11 -5) rotate(30) scale(2)"/>'));
  });

  it("moves along the page, not along a rotated shape's own axes", () => {
    const id = open(svg('<rect x="1" y="1" transform="rotate(90)"/>'));
    drag(shape("rect"), 10, 0);
    expect(rawOf(id)).toBe(svg('<rect x="1" y="1" transform="translate(10 0) rotate(90)"/>'));
  });

  it("is one undo step, and none for a plain click", () => {
    const id = open(RICH);
    fireEvent.pointerDown(shape("rect"), { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 5 });
    expect(docOf(id).dirty).toBe(false);
    drag(shape("rect"), 10, 10);
    expect(rawOf(id)).toBe(RICH.replace('<rect x="1" y="2"', '<rect x="11" y="12"'));
    act(() => { useDocs.getState().undo(id); });
    expect(rawOf(id)).toBe(RICH);
  });
});

describe("markup the canvas does not model", () => {
  const HOSTILE = [
    '<image href="data:x" onerror="window.pwned=1" width="5"/>',
    '<polygon points="0,0 9,9 0,9" onclick="window.pwned=1" class="keep"/>',
    "<script>window.pwned=1</script>",
    '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="window.pwned=1"/></body></foreignObject>',
    '<iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:window.pwned=1"/>',
    '<a href=" java&#10;script:window.pwned=1"><polyline points="1,1 2,2"/><set attributeName="href" to="javascript:window.pwned=1"/></a>',
    '<defs><linearGradient id="g1"><stop offset="0" stop-color="red"/></linearGradient></defs>',
  ].join("");

  it("is drawn without anything that can run, and saved whole", () => {
    const id = open(svg(HOSTILE));
    const drawn = canvas().querySelectorAll("*");
    const names = [...drawn].map((el) => el.localName.toLowerCase());
    expect(names).toEqual(expect.arrayContaining(["image", "polygon", "polyline", "lineargradient", "stop"]));
    for (const banned of ["script", "foreignobject", "iframe", "img", "set"]) expect(names).not.toContain(banned);
    for (const el of drawn) {
      for (const a of el.attributes) {
        expect(a.name.toLowerCase().startsWith("on")).toBe(false);
        expect(a.value.replace(/\s/g, "")).not.toContain("javascript:");
      }
    }
    expect(shape("polygon").getAttribute("class")).toBe("keep");
    expect(docOf(id)).toMatchObject({ raw: svg(HOSTILE), dirty: false });

    fireEvent.click(screen.getByRole("button", { name: "Rect" }));
    expect(rawOf(id).startsWith(svg(HOSTILE).slice(0, -"</svg>".length))).toBe(true);
  });
});
