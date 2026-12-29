/* sparkBook · ImageEditor.test.tsx
   What reaches the document, and when. jsdom has no canvas, so canvases
   here record what was painted on them and "encode" to that list. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

const painted = vi.hoisted(() => new WeakMap<object, string[]>());

vi.mock("@lib/binary", async (original) => ({
  ...(await original<typeof import("@lib/binary")>()),
  base64ToObjectUrl: (raw: string) => raw,
  // The first layer is whatever the document held.
  loadImage: async (raw: string) => {
    const img = { naturalWidth: 100, naturalHeight: 80 };
    painted.set(img, decode(raw)?.ink ?? ["photo"]);
    return img;
  },
}));

/** What the files hold, and the name given in the Save As dialog. */
const disk = vi.hoisted(() => ({ files: {} as Record<string, string>, saveAs: "" }));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  readFileBase64: async (path: string) => {
    if (!(path in disk.files)) throw new Error("not found");
    return disk.files[path];
  },
  writeFileBase64: async (path: string, raw: string) => { disk.files[path] = raw; },
  saveFileDialog: async () => disk.saveAs,
}));

import { useDocs } from "@store/documents";
import { ImageEditor } from "./index";

/** The type and paint of an encoded canvas, or null for other bytes. */
function decode(raw: string): { mime: string; ink: string[] } | null {
  try { return JSON.parse(atob(raw)); } catch { return null; }
}

/** Types this browser writes. Any other comes out as PNG, as the spec says. */
let encodes: string[];

function fakeCanvas() {
  const contexts = new WeakMap<object, unknown>();
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    const ink = () => painted.get(this) ?? [];
    const add = (...marks: string[]) => { painted.set(this, [...ink(), ...marks]); };
    const state: Record<string, unknown> = {
      drawImage: (from: object) => add(...(painted.get(from) ?? [])),
      clearRect: () => { painted.set(this, []); },
      fill: () => add(`dot ${state.fillStyle}`),
      stroke: () => add("line"),
      fillRect: () => add(`fill ${state.fillStyle}`),
      fillText: (text: string) => add(`text ${text}`),
    };
    const made = contexts.get(this) ?? new Proxy(state, {
      get: (t, k) => (k in t ? t[k as string] : () => {}),
    });
    contexts.set(this, made);
    return made;
  } as never;
  HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement, mime = "image/png") {
    const type = encodes.includes(mime) ? mime : "image/png";
    return `data:${type};base64,${btoa(JSON.stringify({ mime: type, ink: painted.get(this) ?? [] }))}`;
  };
}

class NoopObserver { observe() {} unobserve() {} disconnect() {} }
class FakePointerEvent extends MouseEvent {}
vi.stubGlobal("ResizeObserver", NoopObserver);
vi.stubGlobal("PointerEvent", FakePointerEvent);
URL.revokeObjectURL = () => {};

const docOf = (id: string) => useDocs.getState().docs[id];
const inkOf = (id: string) => decode(docOf(id).raw)?.ink;
const DOT = "dot #1f5ed0";
const FILE = btoa("the bytes on disk");

function open(name = "photo.png", raw = FILE): string {
  return useDocs.getState().open({ name, path: `/${name}`, mode: "imageedit", raw, binary: true });
}
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function show(id: string) {
  const view = render(<ImageEditor docId={id} />);
  await settle();
  return view;
}
const canvas = () => document.querySelector(".imged__overlay") as Element;
/** A place in the picture. With no layout, the editor shows it at 5%. */
const at = (x: number, y: number) => ({ clientX: x / 20, clientY: y / 20 });
function press() { fireEvent.pointerDown(canvas(), { button: 0, ...at(40, 40) }); }
function dab() { press(); fireEvent.pointerUp(canvas()); }
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const layerNames = () => screen.getAllByLabelText(/^Layer name for/).map((i) => (i as HTMLInputElement).value);

/** What the store sends before it saves or asks what is unsaved. */
function flush(detail: { id?: string }): boolean {
  let proceed = true;
  act(() => { proceed = window.dispatchEvent(new CustomEvent("spark:surface:flush", { cancelable: true, detail })); });
  return proceed;
}

beforeEach(() => {
  cleanup();
  vi.useFakeTimers();
  encodes = ["image/png", "image/jpeg", "image/webp"];
  disk.files = {};
  fakeCanvas();
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("keys typed into the editor's own fields", () => {
  it("do not erase the layer or change tool", async () => {
    const id = open();
    await show(id);
    fireEvent.click(button("Text"));
    const text = screen.getByDisplayValue("Double-click to edit");
    fireEvent.keyDown(text, { key: "Backspace" });
    fireEvent.keyDown(text, { key: "b" });
    fireEvent.keyDown(screen.getByLabelText(/^Layer name for/), { key: "Delete" });
    fireEvent.keyDown(screen.getAllByRole("combobox")[0], { key: "e" });
    await settle(1000);
    expect(button("Text").getAttribute("aria-pressed")).toBe("true");
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
  });

  it("still work on the canvas", async () => {
    await show(open());
    fireEvent.keyDown(document.querySelector(".imged") as Element, { key: "e" });
    expect(button("Eraser").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("handing edits to the document", () => {
  it("opens without touching it", async () => {
    const id = open();
    await show(id);
    await settle(1000);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
  });

  it("marks it unsaved as soon as the brush is down", async () => {
    const id = open();
    await show(id);
    press();
    expect(docOf(id).dirty).toBe(true);
  });

  it("is saved again once undo is back at what the file holds", async () => {
    const id = open();
    disk.files["/photo.png"] = FILE;
    await show(id);
    dab();
    await act(async () => { await useDocs.getState().saveDocument(id); });
    dab();
    expect(docOf(id).dirty).toBe(true);
    fireEvent.click(button("Undo"));
    await settle(500);
    expect(docOf(id).dirty).toBe(false);
  });

  it("follows undo and redo", async () => {
    const id = open();
    await show(id);
    dab();
    await settle(500);
    expect(inkOf(id)).toEqual(["photo", DOT]);
    fireEvent.click(button("Undo"));
    await settle(500);
    expect(docOf(id).raw).toBe(FILE);
    fireEvent.click(button("Redo"));
    await settle(500);
    expect(inkOf(id)).toEqual(["photo", DOT]);
  });

  it("gives back the very file once everything is undone, though it cannot write one", async () => {
    encodes = ["image/png"];
    for (const name of ["photo.jpg", "photo.gif"]) {
      const id = open(name);
      const view = await show(id);
      dab();
      fireEvent.click(button("Undo"));
      await settle(500);
      expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
      view.unmount();
    }
  });

  it("writes again when the quality is changed", async () => {
    const id = open("photo.jpg");
    await show(id);
    fireEvent.change(screen.getByLabelText("Quality"), { target: { value: "50" } });
    await settle(500);
    expect(decode(docOf(id).raw)?.mime).toBe("image/jpeg");
    expect(docOf(id).dirty).toBe(true);
  });

  it("keeps every step when undo is pressed faster than it can finish", async () => {
    const id = open();
    await show(id);
    dab(); dab();
    const surface = document.querySelector(".imged") as Element;
    fireEvent.keyDown(surface, { key: "z", ctrlKey: true });
    fireEvent.keyDown(surface, { key: "z", ctrlKey: true });
    await settle(600);
    expect(docOf(id).raw).toBe(FILE);
    fireEvent.keyDown(surface, { key: "y", ctrlKey: true });
    await settle(600);
    expect(inkOf(id)).toEqual(["photo", DOT]);
  });

  it("does it before it goes away", async () => {
    const id = open();
    const view = await show(id);
    dab();
    view.unmount();
    expect(inkOf(id)).toEqual(["photo", DOT]);
  });

  it("does it at once when asked, for its own document or for all", async () => {
    const id = open();
    await show(id);
    dab();
    flush({ id: "another" });
    expect(docOf(id).raw).toBe(FILE);
    flush({ id });
    expect(inkOf(id)).toEqual(["photo", DOT]);
    dab();
    flush({});
    expect(inkOf(id)).toEqual(["photo", DOT, DOT]);
  });
});

describe("what is a step to undo", () => {
  const drag = (from: [number, number], to: [number, number]) => {
    fireEvent.pointerDown(canvas(), { button: 0, ...at(...from) });
    fireEvent.pointerMove(canvas(), at(...to));
    fireEvent.pointerUp(canvas());
  };

  it("is nothing when nothing was changed", async () => {
    const id = open();
    await show(id);
    for (const name of ["Raise layer", "Lower layer", "Merge down", "Lock Background"]) fireEvent.click(button(name));
    fireEvent.change(screen.getByLabelText(/^Layer name for/), { target: { value: "Sky" } });
    fireEvent.click(button("Unlock Sky"));
    for (const tool of ["Move layer", "Rectangle", "Line"]) { fireEvent.click(button(tool)); drag([20, 20], [20, 20]); }
    await settle(500);
    expect(button("Undo").disabled).toBe(true);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
    expect(layerNames()).toEqual(["Sky"]);
  });

  it("is all of one pull on the opacity, which Ctrl+Z on the slider takes back", async () => {
    await show(open());
    const slider = document.querySelector(".imged__layerprops input") as HTMLInputElement;
    fireEvent.pointerDown(slider);
    for (const value of ["80", "60", "40"]) fireEvent.change(slider, { target: { value } });
    expect(slider.value).toBe("40");
    fireEvent.keyDown(slider, { key: "z", ctrlKey: true });
    expect(slider.value).toBe("100");
    expect(button("Undo").disabled).toBe(true);
  });

  it("does not touch a locked layer", async () => {
    const id = open();
    await show(id);
    fireEvent.click(button("Lock Background"));
    fireEvent.keyDown(document.querySelector(".imged") as Element, { key: "Delete" });
    dab();
    await settle(500);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
  });

  it("crops to what is in the picture when the box is drawn past its edge", async () => {
    await show(open());
    fireEvent.click(button("Crop"));
    drag([60, 50], [-30, -20]);
    fireEvent.keyDown(document.querySelector(".imged") as Element, { key: "Enter" });
    expect(screen.getByText("60 × 50")).toBeTruthy();
    fireEvent.click(button("Undo"));
    expect(screen.getByText("100 × 80")).toBeTruthy();
  });
});

describe("the type of file written", () => {
  const notice = () => document.querySelector(".imged__notice")?.textContent ?? "";
  function saveAsRequests() {
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("spark:saveas:open", on);
    return { seen, stop: () => window.removeEventListener("spark:saveas:open", on) };
  }

  it.each([
    ["photo.png", "image/png"], ["photo.jpg", "image/jpeg"], ["photo.JPEG", "image/jpeg"], ["photo.webp", "image/webp"],
  ])("is the one %s names", async (name, mime) => {
    const id = open(name);
    await show(id);
    dab();
    await settle(500);
    expect(decode(docOf(id).raw)?.mime).toBe(mime);
    expect(notice()).toBe("");
  });

  it.each(["photo.gif", "photo.bmp", "photo.ico", "photo.avif", "photo.tiff"])(
    "leaves %s alone, says so, and leads to Save As",
    async (name) => {
      const id = open(name);
      await show(id);
      dab();
      await settle(500);
      expect(docOf(id)).toMatchObject({ raw: FILE, dirty: true });
      expect(notice()).toContain(name);
      const { seen, stop } = saveAsRequests();
      fireEvent.click(button("Save as photo.png…"));
      stop();
      expect(seen).toEqual([{ docId: id, suggestedName: "photo.png" }]);
    },
  );

  it("treats a type this browser cannot encode the same way", async () => {
    encodes = ["image/png", "image/jpeg"];
    const id = open("photo.webp");
    await show(id);
    dab();
    await settle(500);
    expect(docOf(id).raw).toBe(FILE);
    expect(notice()).toContain("photo.webp");
  });

  it("does not follow the format picker into a file of another type", async () => {
    const id = open("photo.png");
    await show(id);
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "image/jpeg" } });
    await settle(500);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
    dab();
    await settle(500);
    expect(decode(docOf(id).raw)?.mime).toBe("image/png");
    const { seen, stop } = saveAsRequests();
    fireEvent.click(button("Save as photo.jpg…"));
    stop();
    expect(seen).toEqual([{ docId: id, suggestedName: "photo.jpg" }]);
  });

  it("refuses a save that would leave the edits out", async () => {
    const id = open("photo.gif");
    await show(id);
    expect(flush({ id })).toBe(true);
    dab();
    expect(flush({ id })).toBe(false);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: true });
  });

  it("still refuses once the tab is in the background", async () => {
    const id = open("photo.gif");
    const view = await show(id);
    dab();
    view.unmount();
    expect(flush({ id })).toBe(false);
  });

  it("says so when a save cannot hold the edits", async () => {
    const id = open("photo.gif");
    disk.files["/photo.gif"] = FILE;
    await show(id);
    dab();
    for (const overwrite of [false, true]) {
      const result = await useDocs.getState().saveDocument(id, { overwrite });
      expect(result).toMatchObject({ ok: false, reason: "error" });
      expect(String((result as { error: unknown }).error)).toContain("photo.gif");
    }
    expect((await useDocs.getState().saveAllDirty([id])).errors).toHaveLength(1);
    expect(disk.files["/photo.gif"]).toBe(FILE);
  });

  it("goes back to the file on Revert, though the document never held the edits", async () => {
    const id = open("photo.gif");
    disk.files["/photo.gif"] = FILE;
    await show(id);
    dab();
    expect((button("Undo") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { await useDocs.getState().revert(id); });
    await settle(500);
    expect(docOf(id).dirty).toBe(false);
    expect((button("Undo") as HTMLButtonElement).disabled).toBe(true);
    expect(flush({ id })).toBe(true);
  });

  it("stays unsaved when a file that changed on disk changes back", async () => {
    const id = open("photo.gif");
    await show(id);
    dab();
    disk.files["/photo.gif"] = btoa("someone else");
    await act(async () => { await useDocs.getState().checkDisk([id]); });
    expect(docOf(id)).toMatchObject({ conflict: true, dirty: true });
    disk.files["/photo.gif"] = FILE;
    await act(async () => { await useDocs.getState().checkDisk([id]); });
    expect(docOf(id)).toMatchObject({ conflict: false, dirty: true });
  });

  it("stays unsaved when the store saves it anyway", async () => {
    const id = open("photo.gif");
    disk.files["/photo.gif"] = FILE;
    const view = await show(id);
    dab();
    view.unmount();
    await useDocs.getState().saveDocument(id);
    expect(disk.files["/photo.gif"]).toBe(FILE);
    expect(docOf(id).dirty).toBe(true);
  });

  it.each([
    ["an edited GIF", "photo.gif", true, "/copy.png", { mime: "image/png", ink: ["photo", DOT] }],
    ["an untouched PNG", "photo.png", false, "/copy.jpg", { mime: "image/jpeg", ink: ["fill #ffffff", "photo"] }],
  ])("is the type of the new name after a Save As of %s", async (_, name, edit, path, written) => {
    const id = open(name);
    disk.files[`/${name}`] = FILE;
    await show(id);
    if (edit) dab();
    disk.saveAs = path;
    await act(async () => { await useDocs.getState().saveDocumentAs(id); });
    await settle(500);
    expect(decode(disk.files[path])).toEqual(written);
    expect(disk.files[`/${name}`]).toBe(FILE);
    expect(docOf(id)).toMatchObject({ path, dirty: false });
    expect(notice()).toBe("");
  });

  it.each([
    ["writes the new type when saved", "/photo.jpg", { mime: "image/jpeg", ink: ["fill #ffffff", "photo", DOT] }, false],
    ["stays unsaved if the new type cannot be written", "/photo.gif", null, true],
  ])("after a rename with unsaved edits, %s", async (_, path, written, dirty) => {
    const id = open("photo.png");
    disk.files[path] = FILE;
    await show(id);
    dab();
    await settle(500);
    act(() => { useDocs.getState().setPath(id, path); useDocs.getState().setName(id, path.slice(1)); });
    const proceeds = flush({ id });
    expect(proceeds).toBe(!dirty);
    if (proceeds) await act(async () => { await useDocs.getState().saveDocument(id); });
    expect(decode(disk.files[path])).toEqual(written);
    expect(docOf(id).dirty).toBe(dirty);
  });

  it("does not write a file because it was renamed", async () => {
    const id = open("photo.png");
    disk.files["/photo.jpg"] = FILE;
    await show(id);
    act(() => { useDocs.getState().setPath(id, "/photo.jpg"); useDocs.getState().setName(id, "photo.jpg"); });
    await settle(1000);
    expect(disk.files["/photo.jpg"]).toBe(FILE);
    expect(docOf(id)).toMatchObject({ raw: FILE, dirty: false });
    dab();
    await settle(500);
    expect(decode(docOf(id).raw)?.mime).toBe("image/jpeg");
  });
});

describe("leaving the surface and coming back", () => {
  it("keeps layers, history and selection, and writes nothing", async () => {
    const id = open();
    let view = await show(id);
    dab();
    fireEvent.click(button("Add layer"));
    fireEvent.click(button("Rectangular select"));
    fireEvent.pointerDown(canvas(), { button: 0, ...at(0, 0) });
    fireEvent.pointerMove(canvas(), at(40, 30));
    fireEvent.pointerUp(canvas());
    const selected = () => screen.queryByText(/^sel \d/)?.textContent;
    const before = selected();
    expect(before).toBeTruthy();
    view.unmount();
    const { raw } = docOf(id);
    useDocs.getState().markClean(id);

    view = await show(id);
    await settle(1000);
    expect(layerNames()).toEqual(["Layer 2", "Background"]);
    expect(selected()).toBe(before);
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
    fireEvent.click(button("Undo"));
    await settle(500);
    fireEvent.click(button("Undo"));
    await settle(500);
    expect(layerNames()).toEqual(["Background"]);
    expect(docOf(id).raw).toBe(FILE);
  });

  it("starts over from bytes that were changed elsewhere", async () => {
    const id = open();
    const view = await show(id);
    dab();
    view.unmount();
    const other = btoa(JSON.stringify({ mime: "image/png", ink: ["other"] }));
    useDocs.getState().setRaw(id, other);
    await show(id);
    dab();
    await settle(500);
    expect(inkOf(id)).toEqual(["other", DOT]);
  });

  it("takes in a change to the file while it is open", async () => {
    const id = open();
    await show(id);
    dab();
    act(() => { useDocs.getState().setRaw(id, btoa(JSON.stringify({ mime: "image/png", ink: ["reverted"] }))); });
    await settle(1000);
    expect(inkOf(id)).toEqual(["reverted"]);
    dab();
    await settle(500);
    expect(inkOf(id)).toEqual(["reverted", DOT]);
  });
});
