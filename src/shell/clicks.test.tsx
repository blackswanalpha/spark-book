/* sparkBook — an icon answers at once: a click draws again what it changes
   and leaves the file tree, the tabs and the shells alone. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const drawn = vi.hoisted(() => ({ files: 0, shells: 0 }));
vi.mock("@ui/FileIcon", () => ({ FileIcon: () => { drawn.files++; return null; } }));
// The start page reads on after the app is up, and draws its own rows then.
vi.mock("./home/Home", () => ({ Home: () => null }));
vi.mock("./Terminal/TerminalView", async (original) => ({
  ...(await original<typeof import("./Terminal/TerminalView")>()),
  TerminalView: () => { drawn.shells++; return null; },
}));

import App from "../App";
import { useExplorer } from "@store/explorer";
import { useTerminal } from "@store/terminal";
import { activateProject } from "./projectSession";

/** How often each was drawn while `act` ran. */
async function cost(work: () => void) {
  Object.assign(drawn, { files: 0, shells: 0 });
  await act(async () => { work(); });
  return { ...drawn };
}
/** The title bar's come first. */
const click = (name: string) => () => { fireEvent.click(screen.getAllByRole("button", { name })[0]); };

beforeEach(async () => {
  localStorage.clear();
  window.matchMedia ??= (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView ??= () => {};
  render(<App />);
  await act(async () => { await activateProject("/demo"); });
  await waitFor(() => expect(document.querySelectorAll(".tree-item").length).toBeGreaterThan(4));
  act(() => {
    useTerminal.getState().addSession("/demo");
    useTerminal.getState().addSession("/demo");
  });
});
afterEach(cleanup);

describe("a click on an icon", () => {
  it("that shows the terminal draws no files", async () => {
    expect((await cost(click("Terminal"))).files).toBe(0);
  });

  it("that hides the sidebar draws no files and no shells", async () => {
    expect(await cost(click("Hide sidebar"))).toEqual({ files: 0, shells: 0 });
  });

  it("that opens the settings draws no files and no shells", async () => {
    expect(await cost(click("Settings"))).toEqual({ files: 0, shells: 0 });
  });

  it("on another file draws the rows that change, not every row", async () => {
    const rows = document.querySelectorAll(".tree-item").length;
    const { files } = await cost(() => useExplorer.getState().setSelected("/demo"));
    expect(files).toBeLessThan(rows / 2);
  });

  it("on a shell's tab draws at most that shell", async () => {
    act(() => useTerminal.getState().open());
    const first = useTerminal.getState().sessions[0].id;
    expect((await cost(() => useTerminal.getState().setActiveSession(first))).shells).toBe(0);
  });

  it("and a shell that names itself draws no other shell", async () => {
    const first = useTerminal.getState().sessions[0].id;
    expect((await cost(() => useTerminal.getState().setSessionTitle(first, "⠙ working"))).shells).toBe(0);
  });
});
