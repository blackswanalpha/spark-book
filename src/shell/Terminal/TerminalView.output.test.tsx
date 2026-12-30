/* sparkBook — the terminal surface while the program keeps printing

   A selection is held in screen rows. Output used to scroll underneath it
   and leave it where it was, so Ctrl+Shift+C copied whatever had moved
   into those rows instead of the text the user had picked. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const { frameHandlers, resized, ptyResize, ptySetVisible, ptyWrite, writeClipboardText } = vi.hoisted(() => ({
  frameHandlers: [] as ((f: unknown) => void)[],
  /** Every live ResizeObserver callback. */
  resized: new Set<() => void>(),
  ptyResize: vi.fn((_id: string, _rows: number, _cols: number) => Promise.resolve()),
  ptySetVisible: vi.fn((_id: string, _visible: boolean) => Promise.resolve()),
  ptyWrite: vi.fn((_id: string, _data: string) => Promise.resolve()),
  writeClipboardText: vi.fn((_text: string) => Promise.resolve(true)),
}));

vi.mock("@bridge/commands", () => ({ isTauri: false }));
vi.mock("@bridge/clipboard", () => ({
  writeClipboardText,
  readClipboardText: vi.fn(() => Promise.resolve("")),
}));
vi.mock("@bridge/pty", async (importActual) => ({
  ...(await importActual<typeof import("@bridge/pty")>()),
  ptySpawn: vi.fn(() =>
    Promise.resolve({ id: "pty-1", shell: "/bin/sh", cwd: "/", privilege: "user", rows: 24, cols: 80 }),
  ),
  ptyWrite,
  ptySetVisible,
  ptyResize,
  ptyRefresh: vi.fn(() => Promise.resolve()),
  ptyKill: vi.fn(() => Promise.resolve()),
  ptyScroll: vi.fn(() => Promise.resolve(0)),
  ptyList: vi.fn(() => Promise.resolve([{ id: "pty-1" }])),
  onPtyFrame: vi.fn((_id: string, handler: (f: unknown) => void) => {
    frameHandlers.push(handler);
    return Promise.resolve(() => {});
  }),
  onPtyExit: vi.fn(() => Promise.resolve(() => {})),
  onPtyClipboard: vi.fn(() => Promise.resolve(() => {})),
  onPtyBell: vi.fn(() => Promise.resolve(() => {})),
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private readonly callback: () => void) {}
    observe() { resized.add(this.callback); }
    unobserve() {}
    disconnect() { resized.delete(this.callback); }
  },
);
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};

import { TerminalView } from "./TerminalView";

const ROWS = 24;
let seq = 1;

async function mount(): Promise<HTMLElement> {
  render(<TerminalView cwd="/" privilege="user" />);
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
  const surface = screen.getByRole("textbox", { name: "Terminal" });
  act(() => surface.focus());
  return surface;
}

/** Show `log` the way the host would: the last screenful that ends
    `back` lines above the newest, out of a history of `history` lines. */
function show(log: string[], history: number, back = 0) {
  const end = log.length - back;
  const visible = log.slice(Math.max(0, end - ROWS), end);
  frame({
    lines: visible.map((text, y) => ({ y, spans: text ? [{ col: 0, text }] : [] })),
    scrollback: back,
    scrollbackMax: history,
  });
}

function frame(over: Record<string, unknown>) {
  act(() => {
    for (const handler of frameHandlers) {
      handler({
        id: "pty-1", rows: ROWS, cols: 80, lines: [], full: false,
        cursorRow: 0, cursorCol: 0, cursorVisible: true,
        applicationCursor: false, bracketedPaste: false,
        scrollback: 0, scrollbackMax: 0, alternateScreen: false,
        mouseMode: "none", mouseEncoding: "default", seq: seq++, ...over,
      });
    }
  });
}

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`);

/** Pointer event in grid cells. jsdom lays nothing out, so the grid's
    origin is 0,0 and the cell size comes from its inline style. */
function pointer(surface: HTMLElement, type: string, row: number, col: number) {
  const w = parseFloat(surface.style.width) / 80;
  const h = parseFloat(surface.style.height) / ROWS;
  act(() => {
    surface.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0,
        clientX: col * w, clientY: (row + 0.5) * h,
      }),
    );
  });
}

function drag(surface: HTMLElement, from: [number, number], to: [number, number]) {
  pointer(surface, "pointerdown", ...from);
  pointer(surface, "pointermove", ...to);
  pointer(surface, "pointerup", ...to);
}

function press(surface: HTMLElement, init: KeyboardEventInit & { key: string }) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => void surface.dispatchEvent(event));
  return event;
}

/** What Ctrl+Shift+C puts on the clipboard, or null when it copies nothing. */
async function copied(surface: HTMLElement): Promise<string | null> {
  writeClipboardText.mockClear();
  press(surface, { key: "C", ctrlKey: true, shiftKey: true });
  await act(async () => void (await Promise.resolve()));
  return writeClipboardText.mock.calls[0]?.[0] ?? null;
}

/** Top row of each highlighted band. */
function highlighted(surface: HTMLElement): number[] {
  const h = parseFloat(surface.style.height) / ROWS;
  return [...surface.querySelectorAll<HTMLElement>(".tv__selection")].map((el) =>
    Math.round(parseFloat(el.style.top) / h),
  );
}

beforeEach(() => {
  frameHandlers.length = 0;
  ptyWrite.mockClear();
});
afterEach(cleanup);

describe("a selection while output scrolls", () => {
  it("moves with its text", async () => {
    const surface = await mount();
    show(lines(30), 6);
    drag(surface, [10, 0], [11, 7]);
    expect(await copied(surface)).toBe("line 16\nline 17");

    show(lines(33), 9);
    expect(await copied(surface)).toBe("line 16\nline 17");
    expect(highlighted(surface)).toEqual([7, 8]);
  });

  it("moves with its text once the history is full and stops growing", async () => {
    const surface = await mount();
    show(lines(5024), 5000);
    drag(surface, [10, 0], [10, 9]);
    expect(await copied(surface)).toBe("line 5010");

    show(lines(5027), 5000);
    expect(await copied(surface)).toBe("line 5010");
    expect(highlighted(surface)).toEqual([7]);
  });

  it("stays put when the view is scrolled back and nothing on it moves", async () => {
    const surface = await mount();
    show(lines(60), 36, 10);
    drag(surface, [4, 0], [4, 7]);
    expect(await copied(surface)).toBe("line 30");

    // The host keeps the view on the same text by scrolling back further,
    // until its history is full and the oldest line goes instead.
    show(lines(63), 39, 13);
    expect(await copied(surface)).toBe("line 30");
    show(lines(66), 39, 16);
    expect(await copied(surface)).toBe("line 30");
    expect(highlighted(surface)).toEqual([4]);
  });

  it("goes away with its text rather than copying what replaced it", async () => {
    const surface = await mount();
    show(lines(30), 6);
    drag(surface, [1, 0], [2, 6]);
    expect(await copied(surface)).toBe("line 7\nline 8");

    // Its first row leaves the screen.
    show(lines(32), 8);
    expect(await copied(surface)).toBeNull();
    expect(highlighted(surface)).toEqual([]);
  });

  it("goes away when the program repaints the rows it covers", async () => {
    const surface = await mount();
    frame({ lines: [{ y: 0, spans: [{ col: 0, text: "building 10%" }] }] });
    drag(surface, [0, 0], [0, 12]);
    expect(await copied(surface)).toBe("building 10%");

    // Another row changing is no reason to drop it.
    frame({ lines: [{ y: 5, spans: [{ col: 0, text: "warning" }] }] });
    expect(await copied(surface)).toBe("building 10%");

    frame({ lines: [{ y: 0, spans: [{ col: 0, text: "building 20%" }] }] });
    expect(await copied(surface)).toBeNull();
  });

  it("keeps the end the drag started from on its text", async () => {
    const surface = await mount();
    show(lines(30), 6);
    pointer(surface, "pointerdown", 10, 0);
    pointer(surface, "pointermove", 11, 7);
    show(lines(33), 9);
    // The pointer has not moved on screen; the text has.
    pointer(surface, "pointermove", 11, 7);
    pointer(surface, "pointerup", 11, 7);
    expect(await copied(surface)).toBe("line 16\nline 17\nline 18\nline 19\nline 20");
  });

  it("keeps a drag going after the row it started on has left the screen", async () => {
    const surface = await mount();
    show(lines(30), 6);
    pointer(surface, "pointerdown", 1, 0);
    pointer(surface, "pointermove", 4, 7);
    show(lines(34), 10);
    show(lines(35), 11);
    pointer(surface, "pointermove", 4, 7);
    pointer(surface, "pointerup", 4, 7);
    expect(await copied(surface)).toBe("line 11\nline 12\nline 13\nline 14\nline 15");

    show(lines(36), 12);
    expect(await copied(surface)).toBeNull();
  });

  it("does not end a drag because a row inside it was repainted", async () => {
    const surface = await mount();
    frame({ lines: [{ y: 0, spans: [{ col: 0, text: "tick 1" }] }] });
    pointer(surface, "pointerdown", 0, 0);
    pointer(surface, "pointermove", 0, 4);
    frame({ lines: [{ y: 0, spans: [{ col: 0, text: "tock 2" }] }] });
    pointer(surface, "pointermove", 0, 6);
    pointer(surface, "pointerup", 0, 6);
    expect(await copied(surface)).toBe("tock 2");
  });
});

describe("chords that belong to the app", () => {
  /** Press on the surface: what the shell got, and whether the app's own
      window handler saw the event untouched. */
  async function chord(init: KeyboardEventInit & { key: string }, kittyFlags = 0) {
    const surface = await mount();
    frame({ kittyFlags });
    const seen: KeyboardEvent[] = [];
    const onKey = (e: KeyboardEvent) => void seen.push(e);
    window.addEventListener("keydown", onKey);
    const event = press(surface, init);
    window.removeEventListener("keydown", onKey);
    return {
      shell: ptyWrite.mock.calls.map(([, data]) => data).join(""),
      app: seen.length === 1 && !event.defaultPrevented,
    };
  }

  it.each([
    ["Ctrl+Shift+D, which would end it", { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }],
    ["Ctrl+Shift+A", { key: "A", code: "KeyA", ctrlKey: true, shiftKey: true }],
    ["Ctrl+1", { key: "1", code: "Digit1", ctrlKey: true }],
    ["Ctrl+9", { key: "9", code: "Digit9", ctrlKey: true }],
    ["Ctrl+2 on an AZERTY keyboard", { key: "é", code: "Digit2", ctrlKey: true }],
    ["Cmd+3", { key: "3", code: "Digit3", metaKey: true }],
    ["Ctrl+Tab", { key: "Tab", code: "Tab", ctrlKey: true }],
    ["Ctrl+Shift+Tab", { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true }],
    // WebKitGTK does not name the shifted Tab.
    ["Ctrl+Shift+Tab on WebKitGTK", { key: "Unidentified", code: "Tab", keyCode: 9, ctrlKey: true, shiftKey: true }],
  ])("leaves %s to the app", async (_name, init) => {
    expect(await chord(init)).toEqual({ shell: "", app: true });
    cleanup();
    // A program that asked for the kitty protocol is sent every chord.
    expect(await chord(init, 1)).toEqual({ shell: "", app: true });
  });

  it.each([
    ["Ctrl+K", { key: "k", code: "KeyK", ctrlKey: true }, "\x0b"],
    ["Ctrl+J", { key: "j", code: "KeyJ", ctrlKey: true }, "\n"],
    ["Ctrl+Shift+T", { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true }, "\x14"],
    ["1", { key: "1", code: "Digit1" }, "1"],
    ["Alt+1", { key: "1", code: "Digit1", altKey: true }, "\x1b1"],
    ["Tab", { key: "Tab", code: "Tab" }, "\t"],
    ["Shift+Tab", { key: "Tab", code: "Tab", shiftKey: true }, "\x1b[Z"],
  ])("sends %s to the shell", async (_name, init, bytes) => {
    expect(await chord(init)).toEqual({ shell: bytes, app: false });
  });
});

describe("telling the host whether the terminal is showing", () => {
  let box = { width: 0, height: 0 };
  beforeEach(() => {
    ptySetVisible.mockClear();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ left: 0, top: 0, ...box }) as DOMRect,
    );
  });
  afterEach(() => vi.restoreAllMocks());

  /** What a project going to the back or the front does to the surface. */
  function resizeTo(width: number, height: number) {
    box = { width, height };
    act(() => resized.forEach((callback) => callback()));
  }

  it("says so as its project goes to the back and comes to the front", async () => {
    box = { width: 800, height: 480 };
    await mount();
    expect(ptySetVisible.mock.calls).toEqual([["pty-1", true]]);

    resizeTo(0, 0);
    expect(ptySetVisible).toHaveBeenLastCalledWith("pty-1", false);
    resizeTo(800, 480);
    expect(ptySetVisible).toHaveBeenLastCalledWith("pty-1", true);

    // Another size is not another visibility.
    resizeTo(700, 480);
    expect(ptySetVisible).toHaveBeenCalledTimes(3);
  });

  it("tells the shell the first size of a drag and the one it stops at", async () => {
    box = { width: 800, height: 480 };
    await mount();
    await act(() => new Promise((r) => setTimeout(r, 250)));
    ptyResize.mockClear();
    for (let width = 780; width >= 500; width -= 20) resizeTo(width, 480);
    expect(ptyResize).toHaveBeenCalledTimes(1);
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(ptyResize).toHaveBeenCalledTimes(2);
    const [, , first] = ptyResize.mock.calls[0];
    const [, , last] = ptyResize.mock.calls[1];
    expect(first).toBeGreaterThan(last);
    expect(last).toBe(Math.floor((500 - 16) / 8));
  });

  it("says so for a shell that finished starting out of sight", async () => {
    box = { width: 0, height: 0 };
    await mount();
    expect(ptySetVisible.mock.calls).toEqual([["pty-1", false]]);
  });
});
