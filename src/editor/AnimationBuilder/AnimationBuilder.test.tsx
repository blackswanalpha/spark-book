/* sparkBook · AnimationBuilder.test.tsx
   Render smoke test plus the two interactions that carry the surface:
   a keyframe toggle and a stage edit must both reach `doc.raw`, since
   the file is the scene. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

vi.mock("@bridge/commands", () => ({
  saveFileDialog: vi.fn(async () => null),
  writeFile: vi.fn(async () => ({ path: "", bytes: 0, mtime: "", device: 0, inode: 0 })),
  openFileDialog: vi.fn(async () => null),
  readFileBase64: vi.fn(async () => ""),
  imageMime: () => "image/png",
}));

/* jsdom has neither of these; the stage observes its own box to fit the
   scene, and playback drives a rAF loop. */
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoopResizeObserver);

import { useDocs } from "@store/documents";
import { AnimationBuilder } from "./index";
import { emptyScene, parseScene, sampleLayer, serializeScene } from "./model";

function openScene(): string {
  return useDocs.getState().open({
    name: "intro.sparkanim",
    path: "/intro.sparkanim",
    mode: "animation",
    raw: serializeScene(emptyScene()),
  });
}

const sceneOf = (id: string) => parseScene(useDocs.getState().docs[id].raw)!;

beforeEach(() => {
  cleanup();
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  vi.clearAllMocks();
});

describe("AnimationBuilder", () => {
  it("renders the transport, the stage and the starter layer", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    expect(screen.getByTitle("Play / pause (Space)")).toBeTruthy();
    expect(screen.getByLabelText("Loop")).toBeTruthy();
    expect(screen.getByDisplayValue("Box")).toBeTruthy();
    expect(document.querySelector(".anim__stage")).toBeTruthy();
  });

  it("shows the scene length and stage size from the file", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    expect(screen.getByDisplayValue("3000")).toBeTruthy();
    expect(screen.getByLabelText("Stage width")).toHaveProperty("value", "960");
  });

  it("writes a duration change back to the document", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.change(screen.getByDisplayValue("3000"), { target: { value: "5000" } });
    expect(sceneOf(id).duration).toBe(5000);
    expect(useDocs.getState().docs[id].dirty).toBe(true);
  });

  it("adds a layer of the chosen kind", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.click(screen.getByLabelText("Add Text"));
    const scene = sceneOf(id);
    expect(scene.layers).toHaveLength(2);
    expect(scene.layers[1].kind).toBe("text");
  });

  it("removes the selected layer", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.click(screen.getByDisplayValue("Box"));
    fireEvent.click(screen.getByLabelText("Delete layer"));
    expect(sceneOf(id).layers).toHaveLength(0);
  });

  it("toggles a keyframe at the playhead", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    // The starter scene animates x/opacity/rotation but never width.
    expect(sceneOf(id).layers[0].tracks.width).toBeUndefined();
    fireEvent.click(screen.getByLabelText("Add Width keyframe"));
    expect(sceneOf(id).layers[0].tracks.width).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Remove Width keyframe"));
    expect(sceneOf(id).layers[0].tracks.width).toBeUndefined();
  });

  it("edits an animated property as a keyframe, not as the base value", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    const before = sceneOf(id).layers[0];
    // "Rotation" also names the easing select once a key sits at the
    // playhead, so target the number field by role.
    fireEvent.change(screen.getByRole("spinbutton", { name: "Rotation" }), { target: { value: "45" } });
    const after = sceneOf(id).layers[0];
    expect(after.base.rotation).toBe(before.base.rotation);
    expect(after.tracks.rotation?.find((k) => k.t === 0)?.value).toBe(45);
  });

  it("re-parses when the document's raw changes underneath it", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    const next = emptyScene();
    next.layers[0].name = "Renamed";
    act(() => { useDocs.getState().setRaw(id, serializeScene(next)); });
    expect(screen.getByDisplayValue("Renamed")).toBeTruthy();
  });

});

/* jsdom's PointerEvent support varies by version; a MouseEvent carries
   the coordinates and buttons these handlers read. */
class FakePointerEvent extends MouseEvent {}
vi.stubGlobal("PointerEvent", FakePointerEvent);

describe("AnimationBuilder stage dragging", () => {
  /* The stage has no size in jsdom, so it sits at its minimum scale of
     0.05: one screen pixel is 20 scene units. */
  const layer = () => document.querySelector(".anim__stage > g") as Element;
  const stage = () => document.querySelector(".anim__stage") as Element;
  const handles = () => document.querySelectorAll(".anim__selection rect[pointer-events='all']");

  it("moves a layer on both axes", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.pointerDown(layer(), { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(stage(), { clientX: 105, clientY: 102 });
    fireEvent.pointerMove(stage(), { clientX: 110, clientY: 105 });
    fireEvent.pointerUp(stage());
    const box = sampleLayer(sceneOf(id).layers[0], 0);
    const from = sampleLayer(emptyScene().layers[0], 0);
    expect({ dx: box.x - from.x, dy: box.y - from.y }).toEqual({ dx: 200, dy: 100 });
  });

  it("resizes from the top-left corner with the opposite corner fixed", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    const from = sampleLayer(sceneOf(id).layers[0], 0);
    fireEvent.pointerDown(handles()[0], { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(stage(), { clientX: 98, clientY: 99 });
    fireEvent.pointerUp(stage());
    const to = sampleLayer(sceneOf(id).layers[0], 0);
    expect(to).toMatchObject({
      x: from.x - 40, y: from.y - 20, width: from.width + 40, height: from.height + 20,
    });
  });

  it("is one undo step however far the pointer travels", () => {
    const id = openScene();
    const before = useDocs.getState().docs[id].raw;
    render(<AnimationBuilder docId={id} />);
    fireEvent.pointerDown(layer(), { clientX: 100, clientY: 100 });
    for (let i = 1; i <= 8; i++) fireEvent.pointerMove(stage(), { clientX: 100 + i, clientY: 100 + i });
    fireEvent.pointerUp(stage());
    expect(useDocs.getState().docs[id].raw).not.toBe(before);
    act(() => { useDocs.getState().undo(id); });
    expect(useDocs.getState().docs[id].raw).toBe(before);
  });

  it("writes nothing for a click that does not move", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.pointerDown(layer(), { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(stage(), { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(stage());
    expect(useDocs.getState().docs[id].dirty).toBe(false);
  });
});

describe("AnimationBuilder undo keys", () => {
  it("undoes and redoes through the document", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.click(screen.getByLabelText("Add Text"));
    const stage = document.querySelector(".anim__stage") as Element;
    fireEvent.keyDown(stage, { key: "z", ctrlKey: true });
    expect(sceneOf(id).layers).toHaveLength(1);
    fireEvent.keyDown(stage, { key: "Z", ctrlKey: true, shiftKey: true });
    expect(sceneOf(id).layers).toHaveLength(2);
    fireEvent.keyDown(stage, { key: "z", ctrlKey: true });
    fireEvent.keyDown(stage, { key: "y", ctrlKey: true });
    expect(sceneOf(id).layers).toHaveLength(2);
  });

  it("leaves Ctrl+Z to a field that has focus", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.click(screen.getByLabelText("Add Text"));
    fireEvent.keyDown(screen.getByDisplayValue("Box"), { key: "z", ctrlKey: true });
    expect(sceneOf(id).layers).toHaveLength(2);
  });

  it("shows an undo that follows an edit at once", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    fireEvent.change(screen.getByDisplayValue("3000"), { target: { value: "5000" } });
    act(() => { useDocs.getState().undo(id); });
    expect(screen.getByDisplayValue("3000")).toBeTruthy();
  });
});

describe("AnimationBuilder with a file it cannot read", () => {
  it.each(["{ not json", "[]", "42", "null"])("reports %s and never writes to it", (raw) => {
    const id = useDocs.getState().open({ name: "broken.sparkanim", mode: "animation", raw });
    render(<AnimationBuilder docId={id} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    // No control that could commit a scene over the file.
    expect(screen.queryByLabelText("Add Text")).toBeNull();
    expect(screen.queryByLabelText("Stage width")).toBeNull();
    expect(useDocs.getState().docs[id]).toMatchObject({ raw, dirty: false });
  });

  it("offers the source view", () => {
    const id = useDocs.getState().open({ name: "broken.sparkanim", mode: "animation", raw: "{ not json" });
    render(<AnimationBuilder docId={id} />);
    fireEvent.click(screen.getByRole("button", { name: "Open as code" }));
    expect(useDocs.getState().docs[id].mode).toBe("code");
  });

  it("comes back once the text parses again", () => {
    const id = openScene();
    render(<AnimationBuilder docId={id} />);
    act(() => { useDocs.getState().setRaw(id, "{ half"); });
    expect(screen.getByRole("alert")).toBeTruthy();
    act(() => { useDocs.getState().undo(id); });
    expect(screen.getByDisplayValue("Box")).toBeTruthy();
  });

  it("starts an empty file from the default scene without writing it", () => {
    const id = useDocs.getState().open({ name: "new.sparkanim", mode: "animation", raw: "" });
    render(<AnimationBuilder docId={id} />);
    expect(screen.getByDisplayValue("Box")).toBeTruthy();
    expect(useDocs.getState().docs[id]).toMatchObject({ raw: "", dirty: false });
  });
});
