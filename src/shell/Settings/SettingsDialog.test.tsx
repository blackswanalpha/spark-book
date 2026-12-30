/* ============================================================
   sparkBook · src/shell/Settings/SettingsDialog.test.tsx

   Regression cover for bugs in the settings sheet:

     1. It could not be moved.
     2. Title and description were separate grid children, so the
        description absorbed the 1fr row and the section list was
        pushed to the bottom of an otherwise empty sheet.
     3. A mobile width or height could not be typed: every keystroke
        was held to the limits, so "4" was already 280.
     4. It was placed at launch, so in a window made smaller since, or
        zoomed in, it opened over the edge.
     5. After a look at a second section it stayed in the page when it
        was closed, unseen, and took every click.

   jsdom does no layout, so (2) is asserted structurally — the two
   rows the grid is declared for are the header and the section
   layout, and nothing else is an in-flow child.
   ============================================================ */
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { act, render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@theme/ThemeProvider";
import { MOBILE_PRESETS, useSettings } from "@store/settings";
import { SettingsDialog } from "./SettingsDialog";

beforeAll(() => {
  // Radix measures the viewport; jsdom needs these before it will mount.
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

function open() {
  return render(
    <ThemeProvider>
      <SettingsDialog open onOpenChange={() => {}} />
    </ThemeProvider>,
  );
}

function sheet(): HTMLElement {
  const el = document.querySelector<HTMLElement>(".settings");
  if (!el) throw new Error("settings sheet did not render");
  return el;
}

function header(): HTMLElement {
  const el = document.querySelector<HTMLElement>(".settings__head");
  if (!el) throw new Error("settings header did not render");
  return el;
}

/** Pixel value of an inline geometry property. */
function px(el: HTMLElement, prop: "left" | "top"): number {
  return parseFloat(el.style[prop]);
}

describe("SettingsDialog", () => {
  it("positions itself with coordinates, not a centring transform", () => {
    open();
    const el = sheet();
    // The entrance animation owns `transform`; positioning must not.
    expect(el.style.left).not.toBe("");
    expect(el.style.top).not.toBe("");
    expect(el.style.width).not.toBe("");
    expect(el.style.height).not.toBe("");
  });

  it("moves when the header is dragged", () => {
    open();
    const el = sheet();
    const startX = px(el, "left");
    const startY = px(el, "top");

    fireEvent.pointerDown(header(), { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(header(), { clientX: 380, clientY: 260, pointerId: 1 });

    expect(px(el, "left")).toBe(startX + 80);
    expect(px(el, "top")).toBe(startY + 60);

    fireEvent.pointerUp(header(), { clientX: 380, clientY: 260, pointerId: 1 });

    // The drag has ended: further movement must not follow the pointer.
    fireEvent.pointerMove(header(), { clientX: 500, clientY: 500, pointerId: 1 });
    expect(px(el, "left")).toBe(startX + 80);
  });

  it("does not start a drag from the close button", () => {
    open();
    const el = sheet();
    const startX = px(el, "left");

    const close = screen.getByLabelText("Close settings");
    fireEvent.pointerDown(close, { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(header(), { clientX: 420, clientY: 200, pointerId: 1 });

    expect(px(el, "left")).toBe(startX);
  });

  it("keeps the sheet on screen when dragged past the edge", () => {
    open();
    const el = sheet();

    fireEvent.pointerDown(header(), { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(header(), { clientX: 9000, clientY: 9000, pointerId: 1 });

    // At least a grab-able strip stays inside the viewport.
    expect(px(el, "left")).toBeLessThanOrEqual(window.innerWidth - 120);
    expect(px(el, "top")).toBeLessThanOrEqual(window.innerHeight - 48);
  });

  it("lays the sheet out as exactly two rows: header, then sections", () => {
    open();
    const el = sheet();
    const inFlow = Array.from(el.children).filter(
      (c) => !(c as HTMLElement).classList.contains("settings__close"),
    );
    expect(inFlow.map((c) => c.className)).toEqual(["settings__head", "settings__layout"]);
    // The description must be inside the header, not a third row of its own.
    expect(header().querySelector(".settings__desc")).not.toBeNull();
  });
});

describe("where the sheet opens", () => {
  const show = (isOpen: boolean) => (
    <ThemeProvider>
      <SettingsDialog open={isOpen} onOpenChange={() => {}} />
    </ThemeProvider>
  );
  const resize = (w: number, h: number) => {
    window.innerWidth = w;
    window.innerHeight = h;
    fireEvent(window, new Event("resize"));
  };
  const { innerWidth, innerHeight } = window;
  afterEach(() => resize(innerWidth, innerHeight));

  it("is the middle of the window as it is now", () => {
    resize(1280, 800);
    const { rerender } = render(show(false));
    resize(700, 500);
    rerender(show(true));
    const { left, top, width, height } = sheet().style;
    expect(parseFloat(left) * 2 + parseFloat(width)).toBe(700);
    expect(parseFloat(top) * 2 + parseFloat(height)).toBe(500);
  });

  it("is where it was put, once it was moved", () => {
    resize(1280, 800);
    const { rerender } = render(show(true));
    const [x, y] = [px(sheet(), "left"), px(sheet(), "top")];
    fireEvent.pointerDown(header(), { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(header(), { clientX: 200, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(header(), { pointerId: 1 });
    rerender(show(false));
    rerender(show(true));
    expect([px(sheet(), "left"), px(sheet(), "top")]).toEqual([x - 100, y - 50]);
  });
});

describe("the mobile view size", () => {
  const [W, H] = [0, 1];

  function field(i: number): HTMLInputElement {
    return document.querySelectorAll<HTMLInputElement>(".settings__num input")[i];
  }

  function openTerminalPane() {
    useSettings.getState().resetSection("terminal");
    open();
    fireEvent.click(screen.getByText("Terminal"));
  }

  /** Select all, then type: the first key replaces what was there and each
      later one lands after whatever the field shows by then. */
  function type(i: number, text: string) {
    act(() => field(i).focus());
    [...text].forEach((ch, n) => {
      fireEvent.change(field(i), { target: { value: n === 0 ? ch : field(i).value + ch } });
    });
  }

  const stored = () => useSettings.getState().settings.terminal;

  it("takes a width as typed, and saves it when the field is left", () => {
    openTerminalPane();
    type(W, "412");
    expect(field(W).value).toBe("412");
    act(() => field(W).blur());
    expect(field(W).value).toBe("412");
    expect(stored().mobileWidth).toBe(412);
  });

  it("saves on Enter and shows the limit a size was held to", () => {
    openTerminalPane();
    for (const typed of ["5000", "9999"]) {
      type(H, typed);
      fireEvent.keyDown(field(H), { key: "Enter" });
      expect(stored().mobileHeight).toBe(1200);
      expect(field(H).value).toBe("1200");
    }
  });

  it("puts the size back when the field is left empty", () => {
    openTerminalPane();
    const before = stored().mobileWidth;
    act(() => field(W).focus());
    fireEvent.change(field(W), { target: { value: "" } });
    expect(field(W).value).toBe("");
    act(() => field(W).blur());
    expect(field(W).value).toBe(String(before));
    expect(stored().mobileWidth).toBe(before);
  });

  it("shows a preset chosen after typing", () => {
    openTerminalPane();
    type(W, "412");
    act(() => field(W).blur());
    const preset = MOBILE_PRESETS[0];
    fireEvent.click(screen.getByText(preset.label));
    expect([field(W).value, field(H).value]).toEqual([String(preset.w), String(preset.h)]);
  });
});

describe("closing the sheet", () => {
  const sheetFor = (isOpen: boolean) => (
    <ThemeProvider>
      <textarea aria-label="editor" />
      <SettingsDialog open={isOpen} onOpenChange={() => {}} />
    </ThemeProvider>
  );

  it("returns the keyboard to where it was", async () => {
    const { rerender } = render(sheetFor(false));
    act(() => screen.getByLabelText("editor").focus());
    rerender(sheetFor(true));
    await waitFor(() => expect(sheet().contains(document.activeElement)).toBe(true));
    rerender(sheetFor(false));
    await waitFor(() => expect(document.querySelector(".settings")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("editor")));
  });

  it("leaves nothing behind that would take the clicks, whichever section was looked at", async () => {
    const { rerender } = render(sheetFor(true));
    fireEvent.click(screen.getByRole("button", { name: "Editor" }));
    rerender(sheetFor(false));
    await waitFor(() => expect(document.querySelector(".settings")).toBeNull());
  });
});
