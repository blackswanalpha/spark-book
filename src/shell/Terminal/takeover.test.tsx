/* sparkBook — a terminal that is taken over: its shell ends, and the command
   is typed into the new one, once. */
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

const h = vi.hoisted(() => ({ next: 1, did: [] as string[] }));
vi.mock("@bridge/commands", async (original) => ({ ...(await original<typeof import("@bridge/commands")>()), isTauri: false }));
vi.mock("@bridge/pty", async (original) => {
  const session = (id: string, cwd: string) => ({ id, cwd, shell: "/bin/bash", privilege: "user", rows: 24, cols: 80 });
  const off = async () => () => {};
  return {
    ...(await original<typeof import("@bridge/pty")>()),
    ptySpawn: async ({ cwd }: { cwd: string }) => { const id = `pty-${h.next++}`; h.did.push(`${id} starts in ${cwd}`); return session(id, cwd); },
    ptyAdopt: async (id: string) => { h.did.push(`${id} is adopted`); return session(id, "/p"); },
    ptyKill: async (id: string) => { h.did.push(`${id} ends`); },
    ptyWrite: async (id: string, text: string) => { h.did.push(`${id} reads ${JSON.stringify(text)}`); },
    ptyList: async () => null, ptyRefresh: async () => {}, ptyResize: async () => {}, ptySetVisible: async () => {},
    onPtyFrame: off, onPtyExit: off, onPtyClipboard: off, onPtyBell: off,
  };
});

import { useTerminal, DEFAULT_PANEL } from "@store/terminal";
import { TerminalDrawer } from "../TerminalPanel";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const t = () => useTerminal.getState();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  Object.assign(h, { next: 1, did: [] });
  useTerminal.setState({
    isOpen: false, sessions: [], activeId: null, nextOrdinal: 1, spawned: false, restoredOpen: false,
    parked: {}, statuses: {}, bells: new Set(), panel: { ...DEFAULT_PANEL },
  });
});
afterEach(cleanup);

it.each([["another folder", "/p/site"], ["the folder it is in", "/p"]])("in %s", async (_where, cwd) => {
  render(<TerminalDrawer />);
  act(() => { t().open(); t().addSession("/p", { privilege: "user" }); });
  await settle();
  act(() => t().takeSession(t().sessions[0].id, { cwd, name: "Fix the map", initialInput: "claude\r" }));
  await settle();
  // Drawn again for whatever reason, it is not typed again.
  act(() => { t().close(); t().open(); t().setSessionTitle(t().sessions[0].id, "claude"); });
  await settle();
  expect(h.did).toEqual(["pty-1 starts in /p", "pty-1 ends", `pty-2 starts in ${cwd}`, 'pty-2 reads "claude\\r"']);
  expect(t().statuses[t().sessions[0].id]).toMatchObject({ phase: "running", id: "pty-2" });
});

it("that was restored with the shell it had", async () => {
  act(() => t().restoreTabs([{ cwd: "/p", privilege: "user", label: "Terminal 1", adopt: "pty-9" }], 0, 2, false));
  render(<TerminalDrawer />);
  await settle();
  act(() => t().takeSession(t().sessions[0].id, { cwd: "/p", name: "Fix the map", initialInput: "claude\r" }));
  await settle();
  expect(h.did).toEqual(["pty-9 is adopted", "pty-9 ends", "pty-1 starts in /p", 'pty-1 reads "claude\\r"']);
});

it("types once also where React runs every effect twice", async () => {
  render(<StrictMode><TerminalDrawer /></StrictMode>);
  act(() => { t().open(); t().addSession("/p", { privilege: "user" }); });
  await settle();
  act(() => t().takeSession(t().sessions[0].id, { cwd: "/p/site", name: "Fix the map", initialInput: "claude\r" }));
  await settle();
  const typed = h.did.filter((x) => x.includes("reads"));
  expect(typed).toHaveLength(1);
  const { statuses, sessions } = t();
  expect(typed[0]).toContain((statuses[sessions[0].id] as { id: string }).id);
});
