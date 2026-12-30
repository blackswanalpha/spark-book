/* sparkBook — the editor in the window: ready when its view is chosen, and
   the window stays as it is while text is typed in it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";

const drawn = vi.hoisted(() => ({ times: 0 }));
vi.mock("./home/Home", () => ({ Home: () => <p>Home</p> }));
vi.mock("./TopBar", async (original) => {
  const { TopBar } = await original<typeof import("./TopBar")>();
  return { TopBar: (props: TopBarProps) => { drawn.times++; return <TopBar {...props} />; } };
});
vi.mock("./ViewSwitch", async (original) => {
  const { ViewSwitch } = await original<typeof import("./ViewSwitch")>();
  return { ViewSwitch: (props: Parameters<typeof ViewSwitch>[0]) => { drawn.times++; return ViewSwitch(props); } };
});

import App from "../App";
import type { TopBarProps } from "./TopBar";
import { useDocs } from "@store/documents";
import { openDoc, resetDocs } from "@editor/shared/text/testing";

const has = (selector: string) => document.querySelector(selector) !== null;

let id: string;
beforeEach(async () => {
  localStorage.clear();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView ??= () => {};
  render(<App />);
  await waitFor(() => expect(document.body.textContent).toContain("Home"));
  act(() => { id = openDoc({ name: "a.md", raw: "# A\n", mode: "markdown" }); });
});
afterEach(resetDocs);

describe("rich text", () => {
  it("is there at once, without a word that it opens", async () => {
    // It is read a moment after the start.
    await import("@editor/RichEditor");
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    act(() => useDocs.getState().setMode(id, "rich"));
    expect(has(".app__surface-loading")).toBe(false);
    expect(has(".rich-editor")).toBe(true);
  });
});

describe("a key in a file", () => {
  const type = (raw: string) => act(() => {
    useDocs.getState().setRaw(id, raw);
    useDocs.getState().setCursor(id, { line: 1, col: raw.length });
  });

  it("draws the window when the file becomes unsaved, and not after that", () => {
    drawn.times = 0;
    type("# Ab\n");
    expect(drawn.times).toBeGreaterThan(0);
    expect(has(".topbar__dirty")).toBe(true);
    drawn.times = 0;
    type("# Abc d\n");
    expect(drawn.times).toBe(0);
    expect(document.querySelector(".statusbar")!.textContent).toBe("2 wordsLn 1, Col 8");
  });

  it("offers the view that the text now has", () => {
    const views = () => [...document.querySelectorAll(".views button")].map((b) => b.textContent);
    act(() => { id = openDoc({ name: "a.svg", raw: "hello", mode: "code" }); });
    expect(views()).toEqual([]);
    type("<svg></svg>");
    expect(views()).toEqual(["Source", "Draw"]);
  });
});
