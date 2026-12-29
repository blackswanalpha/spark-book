/* Terminals per project: every project's shells stay in the store, so
   their views stay mounted and nothing running is killed by a switch. */
import { describe, it, expect, beforeEach } from "vitest";
import { useTerminal, allSessions, mountedSessions, DEFAULT_PANEL } from "./terminal";

const A = "/a";
const B = "/b";
const t = () => useTerminal.getState();
const live = (id: string) => t().setStatus(id, { phase: "running", id: `pty-${id}`, shell: "bash", privilege: "user" } as never);

beforeEach(() => {
  useTerminal.setState({
    isOpen: false, sessions: [], activeId: null, nextOrdinal: 1, spawned: false, restoredOpen: false,
    nextId: 1, project: A, parked: {}, statuses: {}, bells: new Set(),
    mobile: false, panel: { ...DEFAULT_PANEL }, panelPlaced: false,
  });
});

describe("switching projects", () => {
  it("keeps the shells of the project left behind, and its open panel", () => {
    t().openAt("/a");
    const [a] = t().sessions;
    live(a.id);
    t().enterProject(B);
    expect(t().sessions).toEqual([]);
    expect(t().isOpen).toBe(false);
    expect(allSessions(t())).toEqual([a]);
    expect(t().statuses[a.id]?.phase).toBe("running");

    t().openAt("/b");
    t().enterProject(A);
    expect(t().sessions).toEqual([a]);
    expect(t().activeId).toBe(a.id);
    expect(t().isOpen).toBe(true);
  });

  it("never gives two projects' shells one id, while each counts its tabs from 1", () => {
    t().openAt("/a");
    t().enterProject(B);
    t().openAt("/b");
    const all = allSessions(t());
    expect(new Set(all.map((s) => s.id)).size).toBe(2);
    expect(all.map((s) => s.label)).toEqual(["Terminal 1", "Terminal 1"]);
  });

  it("lists every shell in one order whichever project is in front", () => {
    t().openAt("/a");
    t().enterProject(B);
    t().openAt("/b");
    const order = allSessions(t()).map((s) => s.id);
    t().enterProject(A);
    expect(allSessions(t()).map((s) => s.id)).toEqual(order);
  });

  it("records what a background shell reports", () => {
    t().openAt("/a");
    const id = t().sessions[0].id;
    t().enterProject(B);
    t().setSessionCwd(id, "/a/src");
    t().setSessionTitle(id, "vim");
    t().setStatus(id, { phase: "exited", code: 0 });
    expect(t().parked[A].sessions[0]).toMatchObject({ liveCwd: "/a/src", title: "vim" });
    expect(t().statuses[id]).toEqual({ phase: "exited", code: 0 });
  });
});

describe("which shells run", () => {
  it("restored tabs start no shell until their panel has been opened", () => {
    t().restoreTabs([{ cwd: "/a", privilege: "user", label: "Terminal 1" }], 0, 2, false);
    expect(mountedSessions(t())).toEqual([]);
    t().toggle();
    expect(mountedSessions(t())).toHaveLength(1);
    t().toggle();
    t().enterProject(B);
    expect(mountedSessions(t())).toHaveLength(1);
  });
});

describe("reset and dropProject", () => {
  it("reset empties the project in front only", () => {
    t().openAt("/a");
    const [a] = t().sessions;
    live(a.id);
    t().enterProject(B);
    t().openAt("/b");
    live(t().sessions[0].id);
    t().reset();
    expect(t().sessions).toEqual([]);
    expect(allSessions(t())).toEqual([a]);
    expect(Object.keys(t().statuses)).toEqual([a.id]);
  });

  it("dropProject ends a background project's shells", () => {
    t().openAt("/a");
    live(t().sessions[0].id);
    t().enterProject(B);
    t().dropProject(A);
    expect(allSessions(t())).toEqual([]);
    expect(t().statuses).toEqual({});
    expect(t().parked[A]).toBeUndefined();
  });
});

describe("bells", () => {
  it("mark a background shell until its tab is looked at", () => {
    t().openAt("/a");
    const id = t().sessions[0].id;
    t().enterProject(B);
    t().ring(id);
    expect(t().bells.has(id)).toBe(true);
    t().enterProject(A);
    t().seen();
    expect(t().bells.size).toBe(0);
  });

  it("do not mark the shell in front of a focused window", () => {
    const focused = document.hasFocus;
    document.hasFocus = () => true;
    t().openAt("/a");
    t().ring(t().sessions[0].id);
    expect(t().bells.size).toBe(0);
    document.hasFocus = focused;
  });
});
