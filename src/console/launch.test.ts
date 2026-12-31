/* sparkBook — from the console to a terminal: which one is taken, what is
   typed into it, and what is never started a second time. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  uses: [] as unknown[], live: [] as unknown[], cards: [] as unknown[],
  gone: new Set<string>(), broken: new Set<string>(), did: [] as string[], shell: "/bin/bash",
  meanwhile: () => {}, opened: () => {},
}));
const { answer } = vi.hoisted(() => ({
  answer: <T,>(name: string, value: () => T) => async () => {
    if (h.broken.has(name)) throw new Error(`${name} did not answer`);
    return value();
  },
}));
vi.mock("@bridge/console", () => ({
  ptyUse: answer("ptyUse", () => { h.meanwhile(); return h.uses; }),
  consoleLive: vi.fn(answer("consoleLive", () => h.live)),
  consoleSessions: answer("consoleSessions", () => h.cards),
}));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  stat: async (path: string) => {
    if (h.gone.has(path)) throw { kind: "NotFound", data: { path } };
    return { path, isDir: true, isFile: false, size: 0, mtime: "" };
  },
}));
vi.mock("@bridge/pty", async (original) => ({
  ...(await original<typeof import("@bridge/pty")>()),
  ptyDefaultShell: async () => h.shell,
}));
vi.mock("@shell/projectSession", () => ({
  activateProject: async (root: string | null) => {
    const { useProjects, projectId } = await import("@store/projects");
    const { useTerminal } = await import("@store/terminal");
    const id = projectId(root);
    if (useProjects.getState().activeId !== id) h.did.push(`to ${id}`);
    useProjects.setState({ activeId: id });
    useTerminal.getState().enterProject(id);
    return true;
  },
}));
vi.mock("../agents/runtime", async (original) => ({
  ...(await original<typeof import("../agents/runtime")>()),
  handOver: async (id: string) => { h.did.push(`ended ${id}`); return null; },
  openThread: async () => { h.opened(); },
}));

import { consoleLive, type LiveAgent, type SessionCard, type SessionDetail, type ShellUse } from "@bridge/console";
import { ptyWrite } from "@bridge/pty";
import { useProjects } from "@store/projects";
import { useSettings } from "@store/settings";
import { useTerminal, allSessions, DEFAULT_PANEL } from "@store/terminal";
import { useThreads, type ThreadInfo } from "@store/threads";
import { useTalks, NO_TALK } from "../agents/runtime";
import { setMode, mode } from "@studio/mode";
import { MAX_COMMAND } from "@/content/clips";
import { ask, commandFor, goOn, goOnAll, goToTerminal, handTo, handoverText, resumeLast, run } from "./launch";

const A = "/a", B = "/b";
const t = () => useTerminal.getState();
const tab = (id: string) => allSessions(t()).find((s) => s.id === id)!;
/** The commands typed so far, by tab in the order of the tabs. */
const typed = () => t().sessions.map((s) => s.initialInput);
let toasts: { kind: string; title: string; body?: string }[] = [];
const onToast = (e: Event) => toasts.push({ kind: e.type.split(":")[2], ...(e as CustomEvent).detail });

/** A tab whose shell runs, and how it is used. */
function shell(use: Partial<ShellUse> = {}, more: Parameters<ReturnType<typeof t>["addSession"]>[1] = {}): string {
  t().addSession(t().project, { privilege: "user", ...more });
  const id = t().activeId!;
  t().setStatus(id, { phase: "running", id: `pty-${id}`, shell: "bash", privilege: "user" });
  h.uses.push({ id: `pty-${id}`, used: false, busy: false, program: null, ...use });
  return id;
}
let n = 0;
const card = (more: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id: `5b0e7a52-${n++}`, cwd: "/a/site", title: "Fix the map", lastPrompt: null, recap: null, branch: "main",
  started: 1, updated: 2, prompts: 3, pulls: [], cost: null, bytes: 1, ...more,
});
const live = (c: SessionCard, more: Partial<LiveAgent> = {}) =>
  h.live.push({ agent: c.agent, session: c.id, pid: 41, cwd: c.cwd, name: null, status: "idle", since: 1, terminal: null, attended: true, ...more });
const thread = (c: SessionCard, running: boolean) => {
  useThreads.setState({ threads: [{ id: "t1", agent: c.agent, session: c.id, title: c.title, root: A, project: A, stand: "done" } as ThreadInfo] });
  useTalks.setState({ talks: { t1: { ...NO_TALK, running } } });
};
const errand = { cwd: "/a/site", name: "Fix the map", command: "claude --resume x" };

beforeEach(() => {
  Object.assign(h, { uses: [], live: [], cards: [], did: [], shell: "/bin/bash", meanwhile: () => {}, opened: () => {} });
  h.gone.clear();
  h.broken.clear();
  toasts = [];
  for (const kind of ["error", "info", "success"]) window.addEventListener(`spark:toast:${kind}`, onToast);
  setMode("terminal");
  useThreads.setState({ threads: [] });
  useTalks.setState({ talks: {} });
  useProjects.setState({ projects: [A, B].map((p) => ({ id: p, rootPath: p, name: p })) as never, openIds: [A, B], activeId: A });
  useTerminal.setState({
    isOpen: false, sessions: [], activeId: null, nextOrdinal: 1, spawned: false, restoredOpen: false,
    project: A, parked: {}, statuses: {}, bells: new Set(), panel: { ...DEFAULT_PANEL },
  });
});
afterEach(() => {
  for (const kind of ["error", "info", "success"]) window.removeEventListener(`spark:toast:${kind}`, onToast);
  useSettings.getState().setTerminal({ defaultPrivilege: "user" });
});

describe("run", () => {
  it("takes over a terminal nobody has used, and starts its shell again in the folder", async () => {
    const id = shell();
    t().setSessionTitle(id, "me@host");
    t().setSessionCwd(id, "/a/elsewhere");
    t().close();
    expect(await run(errand)).toBe("unused");
    expect(t().sessions).toHaveLength(1);
    expect(tab(id)).toMatchObject({ cwd: "/a/site", name: "Fix the map", initialInput: "claude --resume x\r", restartKey: 1, title: null, privilege: "user" });
    expect(tab(id).liveCwd).toBeUndefined();
    expect([t().activeId, t().isOpen]).toEqual([id, true]);
  });

  it("starts the shell again also when the folder stays the same", async () => {
    const id = shell();
    await run({ ...errand, cwd: A });
    expect(tab(id)).toMatchObject({ cwd: A, restartKey: 1 });
  });

  it("does not take the old shell for the new one", async () => {
    const id = shell({}, { adopt: { id: "pty-term-moved", privilege: "user" } });
    await run(errand);
    expect(tab(id).adopt).toBeUndefined();
    expect(goToTerminal(`pty-${id}`)).toBe(false);
  });

  it.each<[string, Partial<ShellUse>, Parameters<ReturnType<typeof t>["addSession"]>[1]]>([
    ["with a half-typed line", { used: true }, {}],
    ["that runs a program", { busy: true, program: "vim" }, {}],
    ["of root", {}, { privilege: "root" }],
    ["on another machine", {}, { remote: true, name: "build" }],
    ["that was given a command", {}, { initialInput: "npm test\r" }],
  ])("leaves a terminal %s alone", async (_what, use, more) => {
    const id = shell(use, more);
    const was = tab(id);
    expect(await run(errand)).toBe("new");
    expect(tab(id)).toBe(was);
    expect(t().sessions).toHaveLength(2);
    expect(tab(t().activeId!)).toMatchObject({ cwd: "/a/site", name: "Fix the map", initialInput: "claude --resume x\r", restartKey: 0 });
    expect(t().isOpen).toBe(true);
  });

  it("leaves one that has ended, or is not up yet, alone", async () => {
    const ended = shell(), starting = shell();
    t().setStatus(ended, { phase: "exited", code: 0 });
    t().setStatus(starting, { phase: "starting" });
    expect(await run(errand)).toBe("new");
    expect(t().sessions).toHaveLength(3);
  });

  it("leaves one alone that the host says nothing of, and all of them when it does not answer", async () => {
    shell();
    h.uses = [];
    expect(await run(errand)).toBe("new");
    shell();
    h.broken.add("ptyUse");
    expect(await run(errand)).toBe("new");
    expect(typed().filter(Boolean)).toHaveLength(2);
  });

  it("leaves one alone that was typed into just now, after the host had answered", async () => {
    const id = shell();
    const other = shell();
    t().setActiveSession(id);
    void ptyWrite(`pty-${other}`, "\x1b[I").catch(() => {});
    void ptyWrite(`pty-${id}`, "l").catch(() => {});
    await run(errand);
    expect([tab(id).initialInput, tab(other).initialInput]).toEqual([undefined, "claude --resume x\r"]);
  });

  it("types nothing again when the shell is restarted", async () => {
    const taken = shell();
    await run(errand);
    await run(errand);
    for (const s of t().sessions) t().restartSession(s.id);
    expect(tab(taken).cwd).toBe("/a/site");
    expect(typed()).toEqual([undefined, undefined]);
  });

  it("prefers the terminal in front, then the first", async () => {
    const [first, second, third] = [shell(), shell(), shell()];
    t().setActiveSession(second);
    await run(errand);
    expect(t().activeId).toBe(second);
    t().setActiveSession(second);
    await run(errand);
    expect(t().activeId).toBe(first);
    expect(tab(third).initialInput).toBeUndefined();
  });

  it("gives two calls at once a terminal each", async () => {
    shell();
    const got = await Promise.all([run({ ...errand, command: "one" }), run({ ...errand, command: "two" })]);
    expect(got.sort()).toEqual(["new", "unused"]);
    expect(typed().sort()).toEqual(["one\r", "two\r"]);
  });

  it("opens a new terminal as the user, whatever Settings say", async () => {
    useSettings.getState().setTerminal({ defaultPrivilege: "root" });
    await run(errand);
    expect(t().sessions.map((s) => s.privilege)).toEqual(["user"]);
  });

  it("leaves the Studio for the project that is in front", async () => {
    setMode("studio");
    shell();
    expect(await run(errand)).toBe("unused");
    expect(mode()).toBe("terminal");
    expect(t().project).toBe(A);
  });

  it("starts nothing in another project that came to the front meanwhile", async () => {
    h.meanwhile = () => { useProjects.setState({ activeId: B }); t().enterProject(B); };
    await expect(run(errand)).rejects.toThrow(/no longer in front/);
    expect(allSessions(t())).toEqual([]);
  });
});

describe("commandFor", () => {
  it("knows how each agent goes on, and how it goes on in a copy", () => {
    expect(commandFor({ agent: "claude", id: "5b0e-1" }, "resume")).toBe("claude --resume 5b0e-1");
    expect(commandFor({ agent: "claude", id: "5b0e-1" }, "fork")).toBe("claude --resume 5b0e-1 --fork-session");
    expect(commandFor({ agent: "codex", id: "019b" }, "resume")).toBe("codex resume 019b");
    expect(commandFor({ agent: "codex", id: "019b" }, "fork")).toBe("codex fork 019b");
  });

  it.each(["", "a b", "x;id", "$(id)", "--last", "-", "a\nb", "a/b"])("refuses %j for an id", (id) => {
    expect(() => commandFor({ agent: "claude", id }, "resume")).toThrow();
  });
});

describe("goOn", () => {
  it("resumes in the session's own folder, and forks when asked to", async () => {
    const c = card();
    await goOn(c);
    expect(t().sessions[0]).toMatchObject({ cwd: "/a/site", name: "Fix the map", initialInput: `claude --resume ${c.id}\r` });
    await goOn(c, "fork");
    expect(typed()[1]).toBe(`claude --resume ${c.id} --fork-session\r`);
    expect(toasts).toEqual([]);
  });

  it("shows the terminal a session runs in already", async () => {
    const id = shell({ used: true, busy: true });
    shell({ used: true });
    const c = card();
    live(c, { terminal: `pty-${id}` });
    await goOn(c);
    expect(t().sessions).toHaveLength(2);
    await vi.waitFor(() => expect([t().activeId, t().isOpen]).toEqual([id, true]));
  });

  it("says where a session runs that is open elsewhere, and still forks it", async () => {
    const c = card();
    live(c, { cwd: "/a/site" });
    await goOn(c);
    expect(t().sessions).toEqual([]);
    expect(toasts).toEqual([{ kind: "info", title: "This session is open already", body: expect.stringMatching(/\/a\/site.*41.*Fork/) }]);
    await goOn(c, "fork");
    expect(t().sessions).toHaveLength(1);
  });

  it("starts nothing for one that runs in another window of ours", async () => {
    const c = card();
    live(c, { terminal: "pty-popped-out" });
    await goOn(c);
    expect(t().sessions).toEqual([]);
    expect(toasts[0].body).toMatch(/window/);
  });

  it("ends the program of a thread first, and then goes on in an unused terminal", async () => {
    const id = shell();
    const c = card();
    live(c);
    thread(c, true);
    await goOn(c);
    expect(h.did).toEqual(["ended t1"]);
    expect(tab(id).initialInput).toBe(`claude --resume ${c.id}\r`);
  });

  it("leaves a thread its program when the session cannot go on here", async () => {
    const c = card();
    thread(c, true);
    h.gone.add("/a/site");
    await goOn(c);
    expect(h.did).toEqual([]);
    expect(toasts.map((x) => x.title)).toEqual(["The folder is gone"]);
  });

  it("takes a thread without a program for what it is: a session like any other", async () => {
    const c = card();
    thread(c, false);
    await goOn(c);
    expect([h.did, t().sessions.length]).toEqual([[], 1]);
    // Its session can be open in a terminal somewhere.
    const other = card();
    thread(other, false);
    live(other);
    await goOn(other);
    expect([t().sessions.length, toasts.length]).toEqual([1, 1]);
  });

  it("starts nothing for one that runs in the background, wherever that is by now", async () => {
    const c = card();
    live(c, { attended: false, cwd: "/elsewhere" });
    await goOn(c);
    expect(t().sessions).toEqual([]);
    expect(toasts[0].body).toMatch(/background, in \/elsewhere/);
    expect(consoleLive).toHaveBeenLastCalledWith("/");
  });

  it("finds out that a thread still has its program after the page was read anew", async () => {
    const c = card();
    thread(c, false);
    live(c, { attended: false });
    h.opened = () => useTalks.setState({ talks: { t1: { ...NO_TALK, running: true } } });
    await goOn(c);
    expect([h.did, typed()]).toEqual([["ended t1"], [`claude --resume ${c.id}\r`]]);
  });

  it("shows the tab it was started in for as long as it can be open there, also when the host never sees the agent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const c = card();
      await goOn(c);
      const id = t().activeId!;
      const use = { id: `pty-${id}`, used: true, busy: true, program: null as string | null };
      t().setStatus(id, { phase: "running", id: use.id, shell: "bash", privilege: "user" });
      h.uses.push(use);
      vi.setSystemTime(Date.now() + 3_600_000);
      for (const program of [null, "claude"]) { use.program = program; await goOn(c); }
      expect(t().sessions).toHaveLength(1);
      // Something else runs there now.
      use.program = "vim";
      await goOn(c);
      expect(t().sessions).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });

  it("starts nothing when it cannot tell whether the session runs", async () => {
    h.broken.add("consoleLive");
    await goOn(card());
    expect(t().sessions).toEqual([]);
    expect(toasts).toEqual([{ kind: "error", title: "Could not go on with the session", body: "consoleLive did not answer" }]);
  });

  it("says so when the folder is gone", async () => {
    h.gone.add("/a/site");
    await goOn(card());
    await goOn(card(), "fork");
    expect(t().sessions).toEqual([]);
    expect(toasts.map((x) => [x.kind, x.title])).toEqual([["error", "The folder is gone"], ["error", "The folder is gone"]]);
  });

  it("opens a session once for two clicks, the agent not being up yet", async () => {
    const c = card();
    await Promise.all([goOn(c), goOn(c)]);
    shell({ used: true });
    await goOn(c);
    expect(typed().filter(Boolean)).toHaveLength(1);
    await vi.waitFor(() => expect(tab(t().activeId!).initialInput).toBe(`claude --resume ${c.id}\r`));
    // Closed again, it can be started again.
    t().closeSession(t().activeId!);
    await goOn(c);
    expect(typed().filter(Boolean)).toHaveLength(1);
  });

  it("can be tried again after it failed", async () => {
    const c = card();
    h.gone.add(c.cwd);
    await goOn(c);
    h.gone.clear();
    await goOn(c);
    expect(t().sessions).toHaveLength(1);
  });
});

describe("resumeLast", () => {
  it("leaves a thread that runs its session", async () => {
    const held = card(), last = card();
    h.cards = [held, last];
    thread(held, true);
    await resumeLast();
    expect(h.did).toEqual([]);
    expect(typed()).toEqual([`claude --resume ${last.id}\r`]);
  });

  it("goes on with the latest session that does not run", async () => {
    const [works, last, older] = [card(), card({ agent: "codex" }), card()];
    h.cards = [works, last, older];
    live(works);
    await resumeLast();
    expect(typed()).toEqual([`codex resume ${last.id}\r`]);
  });

  it("says so when there is none", async () => {
    await resumeLast();
    expect(toasts).toHaveLength(1);
  });
});

describe("goOnAll", () => {
  it("gives each a terminal, the unused ones first, and says how many", async () => {
    const id = shell();
    const cards = [card(), card()];
    await goOnAll(cards);
    expect(tab(id).initialInput).toBe(`claude --resume ${cards[0].id}\r`);
    expect(typed()).toEqual(cards.map((c) => `claude --resume ${c.id}\r`));
    expect(toasts).toEqual([{ kind: "success", title: "2 sessions started", body: undefined }]);
  });

  it("starts each once when it is pressed twice", async () => {
    const cards = [card(), card()];
    await Promise.all([goOnAll(cards), goOnAll(cards)]);
    expect(t().sessions).toHaveLength(2);
  });

  it("leaves out what runs, what has no folder and what is too many, and says why", async () => {
    const runs = card({ title: "Runs" }), held = card({ title: "Held" }), gone = card({ title: "Gone", cwd: "/a/gone" });
    live(runs);
    thread(held, true);
    h.gone.add("/a/gone");
    await goOnAll([runs, held, gone, ...Array.from({ length: 8 }, () => card())]);
    expect(t().sessions).toHaveLength(6);
    expect(h.did).toEqual([]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].title).toBe("6 of 11 sessions started");
    expect(toasts[0].body).toMatch(/^Running already: Runs, Held\. The folder is gone: Gone\. Only 6 start at a time: Fix the map, Fix the map\.$/);
  });
});

describe("ask", () => {
  const start = async (prompt: string, to: Partial<Parameters<typeof ask>[2]> = {}, agent: "claude" | "codex" = "claude") => {
    await ask(agent, prompt, { cwd: A, ...to });
    return t().sessions[t().sessions.length - 1].initialInput;
  };

  it("starts the agent with the prompt, which no shell reads", async () => {
    expect(await start("fix the map")).toBe("claude -- 'fix the map'\r");
    expect(await start("fix the map", {}, "codex")).toBe("codex -- 'fix the map'\r");
    expect(await start(`it's "$HOME" $(id) \`id\` !! \\n`)).toBe(`claude -- 'it'\\''s "$HOME" $(id) \`id\` !! '\\\\'n'\r`);
  });

  it("starts the agent alone without a prompt", async () => {
    expect(await start("")).toBe("claude\r");
    expect(await start(" \n ", { worktree: true })).toBe("claude --worktree\r");
  });

  it("keeps a prompt from being an option, the name of a worktree or a command of the agent", async () => {
    expect(await start("--help me out")).toBe("claude -- '--help me out'\r");
    expect(await start("fix the map", { worktree: true })).toBe("claude --worktree -- 'fix the map'\r");
    // `claude -- update` still updates it.
    expect(await start("update")).toBe("claude -- 'update '\r");
  });

  it("types no keys: a line break becomes a space, the rest goes", async () => {
    expect(await start("one\r\n  two\n\nthree\tfour")).toBe("claude -- 'one two three four'\r");
    expect(await start("a\x03b\x1b[Ac\x7fd\x9be\x04 f")).toBe("claude -- 'ab[Acde f'\r");
  });

  it("starts nothing when the prompt is too long, counted as it is typed", async () => {
    const long = async (prompt: string) => { await expect(ask("claude", prompt, { cwd: A })).rejects.toThrow(); };
    await long("word ".repeat(900));
    // Short enough before it is quoted, or counted in letters.
    await long("it's ".repeat(700));
    await long("山 ".repeat(1200));
    expect(t().sessions).toEqual([]);
    expect(toasts.map((x) => x.title)).toEqual(Array(3).fill("The prompt is too long"));
    await start("word ".repeat(700));
    expect(t().sessions).toHaveLength(1);
  });

  it("says so when the folder is gone, or Codex is to make a worktree", async () => {
    h.gone.add(A);
    await expect(ask("claude", "x", { cwd: A })).rejects.toThrow();
    h.gone.clear();
    await expect(ask("codex", "x", { cwd: A, worktree: true })).rejects.toThrow();
    expect([t().sessions.length, toasts.length]).toEqual([0, 2]);
  });

  it("quotes for PowerShell, and types no prompt into the prompt of Windows", async () => {
    h.shell = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    expect(await start("it's here")).toBe("claude -- 'it''s here'\r");
    h.shell = "C:\\Windows\\system32\\cmd.exe";
    const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
    await expect(ask("claude", "x & del y", { cwd: A })).rejects.toThrow();
    agent.mockRestore();
    expect(toasts).toHaveLength(1);
  });
});

describe("handTo", () => {
  const detail = (more: Partial<SessionDetail> = {}): SessionDetail => ({
    prompts: [{ at: 1, text: "Draw the map" }, { at: 2, text: "Open the pull request" }], recaps: [{ at: 1, text: "Old." }, { at: 2, text: "The jump is fixed." }],
    files: [{ path: "/a/site/map.ts", edits: 2 }, { path: "/a/notes.md", edits: 1 }], links: [], pulls: [], models: [], commands: 0, worked: 0,
    cost: null, tokens: null, truncated: false, ...more,
  });

  it("says who worked on what, where, how far it got and what was wanted last", () => {
    const text = handoverText(card(), detail());
    for (const part of ["Claude Code", "Fix the map", "/a/site", "main", "The jump is fixed. What", "Open the pull request. Files", "map.ts", "/a/notes.md", "state of the repository"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toMatch(/Old\.|Draw the map|\/a\/site\/map/);
  });

  it("leaves out what is not known", () => {
    const text = handoverText(card({ branch: null }), detail({ prompts: [], recaps: [], files: [] }));
    expect(text).not.toMatch(/null|undefined|branch|asked|changed/i);
  });

  it("is cut at words, and fits however much quoting adds", async () => {
    const words = (w: string) => Array(4000).fill(w).join(" ");
    const all = detail({
      prompts: [{ at: 1, text: words("it's") }], recaps: [{ at: 1, text: words("the\\path") }],
      files: Array.from({ length: 300 }, (_, i) => ({ path: `/a/site/file-${i}.ts`, edits: 1 })),
    });
    const text = handoverText(card(), all, 400);
    expect(text).toMatch(/it's it's…/);
    expect(text).toMatch(/file-0\.ts.*and \d+ more/);
    await handTo(card(), all, "codex");
    const command = t().sessions[0].initialInput!;
    expect(command).toMatch(/^codex -- /);
    expect(new TextEncoder().encode(command).length).toBeLessThanOrEqual(MAX_COMMAND);
    expect(command.length).toBeGreaterThan(MAX_COMMAND / 2);
    expect(t().sessions[0].cwd).toBe("/a/site");
  });
});

describe("goToTerminal", () => {
  it("finds a terminal in another project, and brings that to the front", async () => {
    const id = shell({ used: true });
    shell({ used: true });
    t().enterProject(B);
    useProjects.setState({ activeId: B });
    setMode("studio");
    expect(goToTerminal(`pty-${id}`)).toBe(true);
    await vi.waitFor(() => expect(t().project).toBe(A));
    expect([t().activeId, t().isOpen, mode()]).toEqual([id, true, "terminal"]);
  });

  it("knows one that is not here", () => {
    shell();
    expect(goToTerminal("pty-9")).toBe(false);
    expect(t().isOpen).toBe(false);
  });
});
