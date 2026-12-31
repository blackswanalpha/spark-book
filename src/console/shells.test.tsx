/* sparkBook — the console beside the terminals: a view that unmounts ends
   its shell, so nothing the console does may take one away. */
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";

const shells = vi.hoisted(() => ({ up: 0, ended: 0 }));
vi.mock("@shell/home/Home", () => ({ Home: () => null }));
vi.mock("./Console", () => ({ default: () => <p>the console</p> }));
vi.mock("@studio/focus", () => ({ focusBox: () => {}, focusStage: () => {} }));
vi.mock("@shell/Terminal/TerminalView", async (original) => ({
  ...(await original<typeof import("@shell/Terminal/TerminalView")>()),
  TerminalView: () => {
    useEffect(() => { shells.up++; return () => { shells.ended++; }; }, []);
    return null;
  },
}));

import App from "../App";
import { useTerminal } from "@store/terminal";
import { useThreads, type ThreadInfo } from "@store/threads";
import { activateProject } from "@shell/projectSession";
import { setMode } from "@studio/mode";
import { useConsole } from "./layout";

// On a busy computer a drawing takes longer than the second it gets by itself.
configure({ asyncUtilTimeout: 15_000 });

const button = () => screen.getByRole("button", { name: /^Console/ });
const pane = () => screen.queryByText("the console");
const key = () => fireEvent.keyDown(document.body, { key: ".", ctrlKey: true });

beforeEach(async () => {
  localStorage.clear();
  window.matchMedia ??= (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView ??= () => {};
  render(<App />);
  await act(async () => { await activateProject("/demo"); });
});
afterEach(() => { act(() => setMode("terminal")); cleanup(); });

it("every shell runs on while the console opens and closes and the mode changes", async () => {
  act(() => {
    useTerminal.getState().open();
    useTerminal.getState().addSession("/demo");
    useTerminal.getState().addSession("/demo");
  });
  expect(shells).toEqual({ up: 2, ended: 0 });
  fireEvent.click(button());
  await waitFor(() => expect(pane()).not.toBeNull());
  expect(button().getAttribute("aria-pressed")).toBe("true");
  act(() => useConsole.getState().setWidth(600));
  key();
  expect(pane()).toBeNull();
  key();
  act(() => setMode("studio"));
  // There the key is the agent's, and the button has no place.
  expect(screen.queryByRole("button", { name: /^Console/ })).toBeNull();
  key();
  expect(useConsole.getState().open).toBe(true);
  act(() => setMode("terminal"));
  fireEvent.click(button());
  expect(shells).toEqual({ up: 2, ended: 0 });
});

it("its button says when something in this project needs the user", () => {
  const thread = (project: string, stand: ThreadInfo["stand"]) =>
    act(() => useThreads.setState({ threads: [{ id: "t", project, root: project, agent: "claude", title: "", stand, seen: true, settled: false } as ThreadInfo] }));
  const waits = () => /needs you/.test(button().getAttribute("aria-label")!);
  thread("/other", "waiting");
  expect(waits()).toBe(false);
  thread("/demo", "waiting");
  expect(waits()).toBe(true);
  thread("/demo", "working");
  expect(waits()).toBe(false);
  act(() => { useTerminal.getState().addSession("/demo"); useTerminal.getState().close(); });
  act(() => useTerminal.getState().ring(useTerminal.getState().sessions[0].id));
  expect(waits()).toBe(true);
});
