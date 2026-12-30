import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Checked } from "@bridge/environments";

/* The host answers a check when the test says so. */
const host = vi.hoisted(() => ({ asked: [] as { machine: unknown; answer: (c: unknown) => void; refuse: (e: unknown) => void }[] }));
vi.mock("@bridge/environments", () => ({
  envCheck: (machine: unknown) => new Promise((answer, refuse) => { host.asked.push({ machine, answer, refuse }); }),
}));

let store: typeof import("./environments");
const state = () => store.useEnvironments.getState();
const settle = () => new Promise((r) => setTimeout(r));

/** The app started again: nothing in memory. */
async function restart() {
  vi.resetModules();
  store = await import("./environments");
  await store.loadEnvironments();
}
const BUILD = { host: "build.example.com", user: "dev", port: 2222, folder: "~/work" };
const FOUND: Checked = { state: "connected", os: "Debian 12", agents: ["claude"] };

beforeEach(async () => {
  localStorage.clear();
  host.asked = [];
  await restart();
});

describe("the saved machines", () => {
  it("are there after a restart as they were left, and not checked", async () => {
    const id = state().add(BUILD, "  Build   box ");
    const gone = state().add({ ...BUILD, host: "gpu" }, "");
    state().pin(id, true);
    void state().check(id);
    host.asked[0].answer(FOUND);
    await settle();
    expect(state().checks[id]).toEqual(FOUND);
    state().remove(gone);
    await settle();
    await restart();
    expect(state().machines).toEqual([{ id, ...BUILD, name: "Build box", pinned: true }]);
    expect(state().checks).toEqual({});
  });

  it("keep one that was added while they were read", async () => {
    state().add(BUILD, "Old");
    await settle();
    vi.resetModules();
    store = await import("./environments");
    state().add({ ...BUILD, host: "gpu" }, "New");
    await settle();
    expect(state().machines.map((m) => m.name)).toEqual(["New", "Old"]);
    await restart();
    expect(state().machines.map((m) => m.name)).toEqual(["New", "Old"]);
  });

  it("show the host when the name is taken away", () => {
    const id = state().add(BUILD, "Build box");
    state().rename(id, "  ");
    expect(store.nameOf(state().machines[0])).toBe("build.example.com");
  });
});

describe("a file that is broken, old or edited by hand", () => {
  it.each([null, "?", 7, [], {}, { machines: "?" }, { machines: [null, 1, "x", {}] }])("is no machines when it is %j", (raw) => {
    expect(store.coerceEnvironments(raw)).toEqual({ machines: [] });
  });

  it("fills in what is missing", () => {
    expect(store.coerceEnvironments({ machines: [{ id: "a", host: "build" }] }).machines)
      .toEqual([{ id: "a", host: "build", user: null, port: null, folder: null, name: "", pinned: false }]);
  });

  it("drops what the form would refuse, and a second one of an id", () => {
    const bad = [
      { host: "-oProxyCommand=x" }, { host: "a;b" }, { host: "$(x)" }, { user: "a\nb" }, { user: "-l" },
      { port: 0 }, { port: 70000 }, { port: "x" }, { folder: "a\rb" }, { folder: "-P" }, { id: "../x" }, { id: "ok" },
    ];
    const machines = [{ id: "ok", ...BUILD }, ...bad.map((b, i) => ({ id: `m${i}`, ...BUILD, ...b }))];
    expect(store.coerceEnvironments({ machines }).machines.map((m) => m.id)).toEqual(["ok"]);
  });
});

describe("a check", () => {
  it("runs once at a time and says what it found", async () => {
    const id = state().add(BUILD, "");
    expect(host.asked).toHaveLength(0);
    void state().check(id);
    void state().check(id);
    expect(host.asked).toHaveLength(1);
    expect(host.asked[0].machine).toMatchObject({ host: "build.example.com", user: "dev", port: 2222 });
    expect(state().checks[id]).toEqual({ state: "checking" });
    host.asked[0].answer(FOUND);
    await settle();
    expect(state().checks[id]).toEqual(FOUND);
  });

  it("that the host refuses is a failure with its words", async () => {
    const id = state().add(BUILD, "");
    void state().check(id);
    host.asked[0].refuse({ kind: "Internal", data: { message: "not an address for ssh" } });
    await settle();
    expect(state().checks[id]).toEqual({ state: "failed", why: "other", said: "not an address for ssh" });
  });

  it("leaves nothing behind for a machine that was removed", async () => {
    const id = state().add(BUILD, "");
    void state().check(id);
    state().remove(id);
    host.asked[0].answer(FOUND);
    await settle();
    expect(state().checks).toEqual({});
  });
});
