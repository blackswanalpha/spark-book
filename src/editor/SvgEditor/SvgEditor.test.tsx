/* sparkBook · SvgEditor.test.tsx
   The file is the drawing: opening never writes, and an edit changes the
   markup it is about and nothing else. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";

vi.mock("@theme/ThemeProvider", () => ({ useTheme: () => ({ isDark: false }) }));
vi.mock("@bridge/commands", () => ({}));

/* jsdom's PointerEvent support varies by version; a MouseEvent carries
   the coordinates these handlers read. */
class FakePointerEvent extends MouseEvent {}
vi.stubGlobal("PointerEvent", FakePointerEvent);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

import { useDocs } from "@store/documents";
import { useSettings } from "@store/settings";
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
  loadFrame();
  return id;
}

/** The drawing's own document. */
const frame = () => document.querySelector(".svg-editor__canvas iframe") as HTMLIFrameElement | null;

/* jsdom lays nothing out. A box is 10 units wide, and an element's matrix
   is the one on its nearest ancestor that spells it out. */
function loadFrame() {
  const f = frame();
  if (!f) return;
  const proto = (f.contentWindow as unknown as { SVGElement: { prototype: object } }).SVGElement.prototype;
  Object.assign(proto, {
    getBBox: () => ({ x: 0, y: 0, width: 10, height: 10 }),
    getScreenCTM(this: Element) {
      const m = this.closest("[transform^=matrix]")?.getAttribute("transform")?.match(/-?[\d.]+/g)?.map(Number) ?? [1, 0, 0, 1, 0, 0];
      return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] };
    },
  });
  fireEvent.load(f);
}

const docOf = (id: string) => useDocs.getState().docs[id];
const rawOf = (id: string) => docOf(id).raw;
const canvas = () => frame()!.contentDocument!.querySelector("svg") as SVGSVGElement;
const stage = () => document.querySelector(".svg-editor__canvas-wrap") as HTMLElement;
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

/** Press the pointer on a drawn element, or on nothing. */
function press(el: Element | null, at = { clientX: 50, clientY: 50 }) {
  frame()!.contentDocument!.elementFromPoint = () => el;
  fireEvent.pointerDown(stage(), at);
}

function drag(el: Element, dx: number, dy: number) {
  press(el);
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
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
  });

  it("lets an empty file be drawn into", () => {
    const id = open("");
    expect(docOf(id).dirty).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add circle" }));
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
    press(shape("rect"));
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
    fireEvent.click(screen.getByRole("button", { name: "Delete shape" }));
    expect(rawOf(id)).toBe(svg("\n  <title>t</title>\n  <circle r='2'/>\n"));
    fireEvent.click(screen.getByRole("button", { name: "Add line" }));
    expect(rawOf(id)).toMatch(/<title>t<\/title>\n {2}<circle r='2'\/>\n {2}<line [^>]*\/>\n<\/svg>$/);
  });

  it("adds to an empty, self-closed drawing", () => {
    const id = open('<svg xmlns="http://www.w3.org/2000/svg" />');
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    expect(new DOMParser().parseFromString(rawOf(id), "image/svg+xml").querySelectorAll("svg > rect")).toHaveLength(1);
  });
});

describe("keys on the canvas", () => {
  it("move, delete and let go of the chosen shape", () => {
    const id = open(svg('<rect x="1" y="2"/>'));
    fireEvent.keyDown(stage(), { key: "ArrowRight" });
    fireEvent.keyDown(stage(), { key: "ArrowUp", shiftKey: true });
    expect(rawOf(id)).toBe(svg('<rect x="2" y="-8"/>'));
    fireEvent.keyDown(stage(), { key: "Escape" });
    fireEvent.keyDown(stage(), { key: "Delete" });
    expect(rawOf(id)).toBe(svg('<rect x="2" y="-8"/>'));
    fireEvent.click(layers()[0]);
    fireEvent.keyDown(stage(), { key: "Delete" });
    expect(rawOf(id)).toBe(svg(""));
  });

  it("belong to a field that has focus", () => {
    const id = open(svg('<rect x="1"/>'));
    for (const key of ["Backspace", "Delete", "ArrowLeft"]) fireEvent.keyDown(field("Fill"), { key });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
  });
});

describe("a new shape", () => {
  it.each([
    ["0 0 800 600", ["100", "100", "160", "100"]],
    ["0 0 24 24", ["3", "6", "4.8", "3"]],
    ["-4000 -3000 8000 6000", ["-3000", "-2000", "1600", "1000"]],
  ])("lies inside a drawing of %s", (viewBox, want) => {
    const id = open(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"></svg>`);
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    const rect = new DOMParser().parseFromString(rawOf(id), "image/svg+xml").querySelector("rect")!;
    expect(["x", "y", "width", "height"].map((a) => rect.getAttribute(a))).toEqual(want);
  });
});

describe("a file with its own styles", () => {
  const STYLED = svg('<style>.a{fill:red}</style><g fill="#0000ff"><rect id="r" class="a" x="1"/></g>');

  it("keeps them, and everything a shape inherits, out of the app's page", () => {
    open(STYLED);
    expect(canvas().querySelector("style")!.textContent).toBe(".a{fill:red}");
    expect(shape("g").getAttribute("fill")).toBe("#0000ff");
    expect(shape("#r").getAttribute("class")).toBe("a");
    expect([...document.querySelectorAll("style")].some((el) => el.textContent?.includes(".a{"))).toBe(false);
  });

  it("allows the frame to fetch nothing", () => {
    open(STYLED);
    expect(frame()!.getAttribute("srcdoc")).toContain("default-src 'none'");
  });

  it("puts a colour where a rule in the file cannot hide it", () => {
    const id = open(STYLED);
    press(shape("#r"));
    fireEvent.pointerUp(window);
    fireEvent.change(field("Fill"), { target: { value: "#123456" } });
    expect(rawOf(id)).toBe(STYLED.replace('x="1"', 'x="1" style="fill: #123456"'));
    expect(field("Fill").value).toBe("#123456");
  });

  it("changes one declaration of a style attribute and keeps the rest as written", () => {
    const id = open(svg('<rect style="-inkscape-x:1;fill:#fff ;stroke:url(#a)" fill="red"/>'));
    expect(field("Fill").value).toBe("#fff");
    fireEvent.change(field("Fill"), { target: { value: "#000" } });
    expect(rawOf(id)).toBe(svg('<rect style="-inkscape-x:1;fill:#000;stroke:url(#a)" fill="red"/>'));
    fireEvent.change(field("Opacity"), { target: { value: "0.5" } });
    expect(rawOf(id)).toContain('fill="red" opacity="0.5"');
  });
});

describe("the size of the drawing", () => {
  it.each([
    ['viewBox="0, 0, 400, 300"', "0 0 400 300"],
    ['width="24" height="24px"', "0 0 24 24"],
    ['width="100%"', "0 0 800 600"],
    ['viewBox="" width="24" height="24"', "0 0 24 24"],
  ])("with %s is %s", (attrs, viewBox) => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect/></svg>`;
    const id = open(raw);
    expect(canvas().getAttribute("viewBox")).toBe(viewBox);
    expect(rawOf(id)).toBe(raw);
  });
});

describe("fitting", () => {
  it("shows the whole of a very large drawing", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(448);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(448);
    open('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21000 40000"><rect/></svg>');
    const { width, height } = (document.querySelector(".svg-editor__canvas") as HTMLElement).style;
    vi.restoreAllMocks();
    expect(parseFloat(height)).toBeCloseTo(400);
    expect(parseFloat(width)).toBeCloseTo(210);
  });
});

describe("a root that only looks like SVG", () => {
  it("shows an empty drawing and leaves the file alone", () => {
    const raw = '<svg xmlns="http://example.com/other"><rect width="9" height="9"/></svg>';
    const id = open(raw);
    expect(canvas().childElementCount).toBe(0);
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
  });
});

describe("undo", () => {
  it("returns to the file as it was, with redo still there", () => {
    const id = open(RICH);
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    act(() => { useDocs.getState().undo(id); });
    expect(rawOf(id)).toBe(RICH);
    act(() => { useDocs.getState().redo(id); });
    expect(rawOf(id)).not.toBe(RICH);
  });

  it("answers Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y on the canvas", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Add circle" }));
    const edited = rawOf(id);
    fireEvent.keyDown(stage(), { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
    fireEvent.keyDown(stage(), { key: "Z", ctrlKey: true, shiftKey: true });
    expect(rawOf(id)).toBe(edited);
    fireEvent.keyDown(stage(), { key: "z", ctrlKey: true });
    fireEvent.keyDown(stage(), { key: "y", ctrlKey: true });
    expect(rawOf(id)).toBe(edited);
  });

  it("answers Ctrl+Z after Delete has disabled itself and dropped focus", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Delete shape" }));
    expect(rawOf(id)).toBe(svg(""));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
  });

  it("leaves Ctrl+Z to a field that has focus", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Add circle" }));
    const edited = rawOf(id);
    fireEvent.keyDown(field("Fill"), { key: "z", ctrlKey: true });
    expect(rawOf(id)).toBe(edited);
  });
});

describe("the code pane", () => {
  it("shows edits made on the canvas", () => {
    const id = open(svg('<rect x="1" fill="red"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    fireEvent.click(layers()[0]);
    fireEvent.change(field("Fill"), { target: { value: "blue" } });
    expect(codePane().state.doc.toString()).toBe(rawOf(id));
  });

  it("keeps what is typed, character for character", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    const at = rawOf(id).indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: "\n\n   <!-- mine -->  " } }); });
    expect(rawOf(id)).toBe(svg('\n\n   <!-- mine -->  <rect x="1"/>'));
  });

  it("stays open, and keeps the text, while the markup is half typed", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    const at = rawOf(id).indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: "<circ" } }); });
    expect(rawOf(id)).toBe(svg('<circ<rect x="1"/>'));
    expect(screen.getByRole("alert")).toBeTruthy();
    act(() => { codePane().dispatch({ changes: { from: at + 5, insert: 'le r="4"/>' } }); });
    loadFrame();
    expect(shape("circle")).toBeTruthy();
  });

  it("keeps Windows line endings", () => {
    const raw = svg('\r\n<rect x="1"/>\r\n');
    const id = open(raw);
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
    const at = codePane().state.doc.toString().indexOf("<rect");
    act(() => { codePane().dispatch({ changes: { from: at, insert: " " } }); });
    expect(rawOf(id)).toBe(svg('\r\n <rect x="1"/>\r\n'));
    act(() => { useDocs.getState().undo(id); });
    expect(rawOf(id)).toBe(raw);
  });
});

describe("the source pane, as an editor", () => {
  it("uses the editor settings, and follows View > Toggle Word Wrap", () => {
    const { settings } = useSettings.getState();
    useSettings.setState({ settings: { ...settings, editor: { ...settings.editor, lineNumbers: false, wordWrap: false } } });
    open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(document.querySelector(".cm-lineNumbers")).toBeNull();
    expect(document.querySelector(".cm-lineWrapping")).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent("spark:view:toggleWordWrap")); });
    expect(document.querySelector(".cm-lineWrapping")).toBeTruthy();
    useSettings.setState({ settings });
  });

  it("can still undo after it was closed and opened again", () => {
    const id = open(svg('<rect x="1"/>'));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    act(() => { codePane().dispatch({ changes: { from: 0, insert: "<!-- a -->" } }); });
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    act(() => { undo(codePane()); });
    expect(rawOf(id)).toBe(svg('<rect x="1"/>'));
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

  it("follows the pointer in a group that is turned and scaled", () => {
    const id = open(svg('<g transform="matrix(0 2 -2 0 100 0)"><rect x="1" y="1"/></g>'));
    drag(shape("rect"), 10, 6);
    expect(rawOf(id)).toContain('<rect x="4" y="-4"/>');
  });

  it("stays put in a group squashed to nothing", () => {
    const raw = svg('<g transform="matrix(0 0 0 0 0 0)"><rect x="1" y="1"/></g>');
    const id = open(raw);
    drag(shape("rect"), 10, 6);
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
  });

  it("moves text whose parts are placed on their own", () => {
    const id = open(svg('<text x="1" y="2"><tspan x="5" y="6">a</tspan></text>'));
    drag(shape("tspan"), 3, 4);
    expect(rawOf(id)).toContain('<text x="1" y="2" transform="translate(3 4)">');
  });

  it("shows the move before it is written, and takes it back when cancelled", () => {
    const id = open(svg('<rect x="1" y="1"/>'));
    press(shape("rect"));
    fireEvent.pointerMove(window, { clientX: 60, clientY: 50 });
    expect(shape("rect").getAttribute("x")).toBe("11");
    expect(field("X").value).toBe("11");
    expect(docOf(id).dirty).toBe(false);
    fireEvent.pointerCancel(window);
    expect(shape("rect").getAttribute("x")).toBe("1");
    expect(docOf(id).dirty).toBe(false);
  });

  it("frames the selected shape's own box, turned with it", () => {
    open(svg('<g transform="matrix(0 2 -2 0 100 0)"><path d="M0 0h10v10"/></g>'));
    press(shape("path"));
    fireEvent.pointerUp(window);
    const points = document.querySelector(".svg-editor__selection polygon")!.getAttribute("points")!
      .split(" ").map((p) => p.split(",").map(Number));
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    // 10 × 10 units, drawn at twice the size around x = 90, y = 10.
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(90);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(10);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(28);
    press(null);
    expect(document.querySelector(".svg-editor__selection polygon")).toBeNull();
  });

  it("is one undo step, and none for a plain click", () => {
    const id = open(RICH);
    press(shape("rect"), { clientX: 5, clientY: 5 });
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
    expect(frame()!.getAttribute("sandbox")).toBe("allow-same-origin");
    for (const banned of ["script", "foreignobject", "iframe", "img", "set"]) expect(names).not.toContain(banned);
    for (const el of drawn) {
      for (const a of el.attributes) {
        expect(a.name.toLowerCase().startsWith("on")).toBe(false);
        expect(a.value.replace(/\s/g, "")).not.toContain("javascript:");
      }
    }
    expect(shape("polygon").getAttribute("class")).toBe("keep");
    expect(docOf(id)).toMatchObject({ raw: svg(HOSTILE), dirty: false });

    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    expect(rawOf(id).startsWith(svg(HOSTILE).slice(0, -"</svg>".length))).toBe(true);
  });
});
