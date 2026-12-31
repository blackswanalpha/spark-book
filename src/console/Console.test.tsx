/* sparkBook · src/console/Console.test.tsx · the keyboard finds the field, also when the console is still being read. */
import { act, cleanup, configure, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { useProjects } from "@store/projects";
import { ConsoleRow } from "./ConsoleRow";
import { makeWay, toggleConsole, useConsole } from "./layout";

// On a busy computer a drawing takes longer than the second it gets by itself.
configure({ asyncUtilTimeout: 15_000 });

const field = () => screen.queryByPlaceholderText("What should an agent do?");

// Reading it takes long on a busy computer. The row still gets it a moment late.
beforeAll(async () => { await import("./Console"); }, 120_000);
beforeEach(() => {
  useConsole.setState({ open: false, view: "now", session: null });
  useProjects.getState().openProject("/demo");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("gives the field the keyboard on the first opening and on every other one", async () => {
  // The frame is there before the console, as it is on a slow computer.
  vi.stubGlobal("requestAnimationFrame", (then: FrameRequestCallback) => { then(0); return 0; });
  render(<ConsoleRow inert={false}><p>editor</p></ConsoleRow>);
  for (let time = 0; time < 2; time++) {
    act(toggleConsole);
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(field()).not.toBeNull();
    act(toggleConsole);
    expect(field()).toBeNull();
  }
});

it("gives the keyboard back to what had it, unless something else took it", async () => {
  vi.stubGlobal("requestAnimationFrame", (then: FrameRequestCallback) => setTimeout(() => then(0)));
  render(<ConsoleRow inert={false}><textarea aria-label="the editor" /><button type="button">other</button></ConsoleRow>);
  const editor = screen.getByLabelText("the editor");
  editor.focus();
  act(toggleConsole);
  await waitFor(() => expect(document.activeElement).toBe(field()));
  act(toggleConsole);
  await waitFor(() => expect(document.activeElement).toBe(editor));
  act(toggleConsole);
  await waitFor(() => expect(document.activeElement).toBe(field()));
  act(toggleConsole);
  screen.getByText("other").focus();
  await new Promise((r) => setTimeout(r, 20));
  expect(document.activeElement).toBe(screen.getByText("other"));
});

it("makes way for what it opened only where it lies over the editor", () => {
  render(<ConsoleRow inert={false}><p>editor</p></ConsoleRow>);
  const wide = (px: number) => Object.defineProperty(document.querySelector(".crow")!, "clientWidth", { value: px, configurable: true });
  act(() => useConsole.getState().setOpen(true));
  wide(900);
  act(makeWay);
  expect(useConsole.getState().open).toBe(true);
  wide(600);
  act(makeWay);
  expect(useConsole.getState().open).toBe(false);
});

it("closes a session with its project", () => {
  useConsole.getState().look({ agent: "claude", id: "a" });
  act(() => { useProjects.getState().openProject("/other"); });
  expect(useConsole.getState()).toMatchObject({ open: true, session: null });
});

it("leaves the keyboard alone when it was closed before it was there", async () => {
  render(<ConsoleRow inert={false}><p>editor</p></ConsoleRow>);
  act(() => { toggleConsole(); toggleConsole(); });
  act(() => useConsole.getState().setOpen(true));
  await screen.findByPlaceholderText("What should an agent do?");
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  expect(document.activeElement).toBe(document.body);
});
