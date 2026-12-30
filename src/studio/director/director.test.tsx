import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_THREAD, type Ask, type Step, type Thread, type Turn } from "../../agents/thread";

const run = vi.hoisted(() => ({
  newThread: vi.fn(async (..._: unknown[]) => "new"), sendMessage: vi.fn(async () => {}), reply: vi.fn(), stopThread: vi.fn(),
  takeBack: vi.fn((..._: unknown[]) => "and the tests"), found: "/usr/bin/claude" as string | null,
}));
vi.mock("@bridge/agents", () => ({ agentFind: async () => run.found }));
vi.mock("@bridge/commands", async (real) => ({ ...(await real<object>()), isTauri: true, projectGitBranches: async () => ({}) }));
const host = vi.hoisted(() => ({ takeKeep: vi.fn(async (..._: unknown[]) => ({})), takes: [] as object[] }));
vi.mock("@bridge/library", () => ({ takeKeep: host.takeKeep, takeList: async () => host.takes, takeRestore: async () => {}, mediaList: async () => [] }));
vi.mock("../../agents/runtime", async (real) => ({
  ...(await real<object>()), openThread: async () => {}, newThread: run.newThread, sendMessage: run.sendMessage,
  reply: run.reply, stopThread: run.stopThread, takeBack: run.takeBack,
}));

import { useProjects } from "@store/projects";
import { useSettings } from "@store/settings";
import { useThreads, type ThreadInfo } from "@store/threads";
import { useDocs } from "@store/documents";
import { useTalks } from "../../agents/runtime";
import { useMarks } from "../marks";
import { useResults } from "../results";
import { Director } from "./Director";
import { ModeSwitch } from "../ModeSwitch";
import { ThreadDialogs, mayEndAgents } from "./ThreadDialogs";

const project = (name: string) => ({ id: `/${name}`, rootPath: `/${name}`, name, lastOpened: 1 });
const info = (over: Partial<ThreadInfo> = {}): ThreadInfo => ({
  id: "t1", project: "/harbor", root: "/harbor", agent: "claude", title: "Keep unsent edits", model: null, access: "ask",
  session: null, created: 1, updated: 1, stand: "done", seen: true, settled: false, draft: "", ...over,
});
const step = (over: Partial<Step> = {}): Step => ({ kind: "step", id: "s1", step: "command", title: "npm test", detail: "npm test", status: "done", output: "ok", ...over } as Step);
const turn = (over: Partial<Turn> = {}): Turn => ({ id: "u1", asked: "Fix the sync", start: 1000, end: 135_000, how: "done", items: [], ...over });

function show(thread: Partial<Thread>, of: Partial<ThreadInfo> = {}, talk: object = {}) {
  useThreads.setState({ threads: [info(of)], activeId: "t1" });
  useTalks.setState({ talks: { t1: { thread: { ...EMPTY_THREAD, ready: true, ...thread }, running: true, queue: [], error: null, ...talk } } });
  return render(<Director docked={false} hidden={false} />);
}
const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

beforeEach(() => {
  vi.clearAllMocks();
  run.found = "/usr/bin/claude";
  useProjects.setState({ projects: [project("harbor"), project("ledger")] as never, openIds: ["/harbor", "/ledger"], activeId: "/harbor" });
  useThreads.setState({ threads: [], activeId: null, draft: "", last: { agent: "claude", model: null, access: "ask" } });
});
afterEach(cleanup);

describe("a new thread", () => {
  it("goes to the project in front, and leaves nothing behind in the box", async () => {
    run.newThread.mockImplementation(async () => { useThreads.setState({ threads: [info()], activeId: "t1" }); return "t1"; });
    render(<Director docked={false} hidden={false} />);
    await act(async () => {});
    fireEvent.change(box(), { target: { value: "Fix the sync" } });
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    expect(run.newThread).toHaveBeenCalledWith(expect.objectContaining({ project: "/harbor", root: "/harbor", agent: "claude" }), "Fix the sync");
    // The form is gone by now, and says what it held as it goes.
    expect(useThreads.getState().draft).toBe("");
  });

  it("follows the project in front", async () => {
    render(<Director docked={false} hidden={false} />);
    await act(async () => {});
    act(() => useProjects.setState({ activeId: "/ledger" }));
    expect(screen.getByRole("button", { name: "Project: ledger" })).toBeTruthy();
  });

  it("keeps what was written when the panel is left", async () => {
    const { unmount } = render(<Director docked={false} hidden={false} />);
    await act(async () => {});
    fireEvent.change(box(), { target: { value: "Half a thou" } });
    unmount();
    expect(useThreads.getState().draft).toBe("Half a thou");
  });

  it("says when the agent is not installed, and does not send", async () => {
    run.found = null;
    render(<Director docked={false} hidden={false} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.change(box(), { target: { value: "Fix it" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(run.newThread).not.toHaveBeenCalled();
  });
});

it("an idea goes behind what is written already", async () => {
  render(<Director docked={false} hidden={false} />);
  await act(async () => {});
  fireEvent.change(box(), { target: { value: "For the launch." } });
  fireEvent.blur(box());
  fireEvent.click(screen.getByRole("button", { name: "Make a ten second title card video" }));
  expect(box().value).toBe("For the launch.\n\nMake a ten second title card video");
});

describe("what a message is about", () => {
  const stage = (over = {}) => {
    const id = useDocs.getState().open({ path: "/harbor/hero.png", name: "hero.png", raw: "", mode: "video", ...over } as never) as unknown as string;
    return id ?? useDocs.getState().active!;
  };
  beforeEach(() => { useMarks.setState({ marks: [], without: null, pointing: false }); });
  afterEach(() => useDocs.setState({ docs: {}, order: [], active: null }));
  const send = async (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
  };

  it("is the file on the stage, of which the version before is kept first", async () => {
    stage();
    render(<Director docked hidden={false} />);
    await act(async () => {});
    await send("Warm up the light");
    expect(host.takeKeep).toHaveBeenCalledWith("/harbor/hero.png", ["/harbor/hero.png"]);
    expect(run.newThread).toHaveBeenCalledWith(expect.anything(), "Warm up the light\n\nLook at:\n- hero.png");
    expect(host.takeKeep.mock.invocationCallOrder[0]).toBeLessThan(run.newThread.mock.invocationCallOrder[0]);
  });

  it("leaves that file out when it is taken off, and brings what was pointed at", async () => {
    stage();
    render(<Director docked hidden={false} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Leave out hero.png" }));
    act(() => useMarks.getState().add({ path: "/harbor/out/clip.mp4", label: "0:02", say: "at 0:02" }));
    await send("Use the light of this moment");
    expect(run.newThread).toHaveBeenCalledWith(expect.anything(), "Use the light of this moment\n\nLook at:\n- out/clip.mp4, at 0:02");
    // Said once. The next message is about what is pointed at next.
    expect(useMarks.getState().marks).toEqual([]);
  });

  it("does not go when the file could not be saved, and the text comes back", async () => {
    const id = stage({ path: "/harbor/brief.md", name: "brief.md", mode: "markdown" });
    useDocs.setState((s) => ({ docs: { ...s.docs, [id]: { ...s.docs[id], dirty: true } }, saveDocument: async () => ({ ok: false, reason: "conflict" }) as never }));
    render(<Director docked hidden={false} />);
    await act(async () => {});
    await send("Tighten this");
    expect(run.newThread).not.toHaveBeenCalled();
    expect(box().value).toBe("Tighten this");
  });

  it("is shown apart from what was said", () => {
    show({ turns: [turn({ asked: "Make it dusk\n\nLook at:\n- out/hero.png, at 0:02" })] });
    expect(screen.getByText("hero.png").closest("li")?.textContent).toBe("hero.png, at 0:02");
    expect(screen.getByText("Make it dusk")).toBeTruthy();
  });
});

describe("what a turn made", () => {
  afterEach(() => { useResults.setState({}, true); host.takes = []; });
  it("goes to the stage, and can be held against what was there before", async () => {
    useResults.setState({ "t1/u1": ["/harbor/out/hero.png", "/harbor/out/new.png"] }, true);
    host.takes = [{ id: "5.png", path: "/takes/5.png", at: 500, size: 1, current: false }];
    show({ turns: [turn()] });
    const made = screen.getByRole("region", { name: "What it made" });
    expect(within(made).getByRole("button", { name: "hero.png" })).toBeTruthy();
    expect((await within(made).findAllByRole("button", { name: /^Compare .* with before$/ })).length).toBe(2);
  });
});

describe("a turn", () => {
  const items: Turn["items"] = [
    { kind: "text", id: "a", t: 1, text: "Looking." }, step(), step({ id: "s2", title: "npm run lint", detail: "npm run lint" }), { kind: "text", id: "b", t: 1, text: "All **good** now." },
  ];
  it("shows its steps while it works, and folds them when it is done", () => {
    const { unmount } = show({ turns: [turn({ end: undefined, how: undefined, items })] });
    expect(screen.getByText("npm test")).toBeTruthy();
    expect(screen.getByText("Working")).toBeTruthy();
    unmount();
    show({ turns: [turn({ items })] });
    expect(screen.queryByText("npm test")).toBeNull();
    expect(screen.getByText("good")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Worked for 2m 14s/ }));
    expect(screen.getByText("npm test")).toBeTruthy();
    expect(screen.getByText("Looking.")).toBeTruthy();
  });

  it("lists the files it changed, with what changed in them", () => {
    show({ turns: [turn({ items: [step({ step: "edit", title: "src/sync.ts", detail: "", output: "", files: [{ path: "/harbor/src/sync.ts", kind: "edit", diff: "@@ -1 +1 @@\n-old\n+new", added: 1, removed: 1 }] })] })] });
    const files = screen.getByRole("region", { name: "Changed files" });
    fireEvent.click(within(files).getByRole("button", { name: /^src\/sync\.ts/ }));
    expect(within(files).getByText("+new")).toBeTruthy();
  });

  it("colours the code in an answer", () => {
    const { container } = show({ turns: [turn({ items: [{ kind: "text", id: "a", t: 1, text: "Now:\n\n```ts\nconst a = 1;\n```" }] })] });
    expect(container.querySelector("pre code")?.textContent).toBe("const a = 1;");
    expect(container.querySelector("pre code span")).toBeTruthy();
  });

  it("goes alone when it cannot be drawn", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    show({ turns: [turn({ items: null as never })] });
    expect(screen.getByRole("alert").textContent).toMatch(/This thread could not be shown/);
    quiet.mockRestore();
  });

  it("fetches no picture that an agent wrote an address for", () => {
    // One that is in the page for a moment is fetched, so taking it out is too late.
    const page = new MutationObserver(() => {});
    page.observe(document.body, { childList: true, subtree: true });
    const { container } = show({ turns: [turn({ items: [{ kind: "text", id: "a", t: 1, text: "![chart](https://example.com/x.png)" }] })] });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("chart");
    const passed = page.takeRecords().flatMap((r) => [...r.addedNodes, ...r.removedNodes]);
    expect(passed.some((n) => n instanceof HTMLImageElement || (n instanceof Element && n.querySelector("img")))).toBe(false);
  });

  it("can be tried again when it failed, with a version kept again", async () => {
    const asked = "Fix the light\n\nLook at:\n- hero.png";
    show({ turns: [turn({ how: "failed", asked })] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(host.takeKeep).toHaveBeenCalledWith("/harbor/hero.png", ["/harbor/hero.png"]);
    expect(run.sendMessage).toHaveBeenCalledWith("t1", asked);
  });
});

describe("what an agent waits for", () => {
  const working = [turn({ end: undefined, how: undefined })];
  const approve: Ask = { kind: "approve", id: "q1", step: "command", title: "Run the tests", detail: "npm test", always: true } as Ask;

  it("is answered once, however often it is clicked", () => {
    show({ turns: working, asks: [approve] });
    const yes = screen.getByRole("button", { name: "Allow once" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(run.reply.mock.calls).toEqual([["t1", approve, { allow: true }]]);
  });

  it("takes Ctrl+Enter as a yes, but not when it sends a message", async () => {
    show({ turns: working, asks: [approve] });
    fireEvent.change(box(), { target: { value: "wait" } });
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true }); });
    expect(run.sendMessage).toHaveBeenCalledWith("t1", "wait");
    expect(box().value).toBe("");
    expect(run.reply).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    expect(run.reply).toHaveBeenCalledWith("t1", approve, { allow: true });
  });

  it("takes no yes from who does not see it", () => {
    useThreads.setState({ threads: [info()], activeId: "t1" });
    useTalks.setState({ talks: { t1: { thread: { ...EMPTY_THREAD, ready: true, turns: working, asks: [approve] }, running: true, queue: [], error: null } } });
    render(<Director docked hidden />);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(run.reply).not.toHaveBeenCalled();
  });

  it("takes one click for one question", () => {
    const ask: Ask = { kind: "question", id: "q2", questions: [{ id: "Which?", text: "Which?", many: false, options: [{ label: "SQLite", about: "" }, { label: "Files", about: "" }] }] } as unknown as Ask;
    show({ turns: working, asks: [ask] });
    fireEvent.click(screen.getByRole("radio", { name: "Files" }));
    expect(run.reply).toHaveBeenCalledWith("t1", ask, { answers: { "Which?": ["Files"] } });
  });

  it("sends a plan back with what to change", () => {
    const ask = { kind: "plan", id: "q3", detail: "1. Do it" } as Ask;
    show({ turns: working, asks: [ask] });
    fireEvent.change(screen.getByRole("textbox", { name: "What to change" }), { target: { value: "Tests first" } });
    // The yes of the keyboard sends the change, and does not agree to the plan.
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(run.reply).toHaveBeenCalledWith("t1", ask, { allow: false, message: "Tests first" });
  });
});

describe("the box in a thread", () => {
  it("offers to stop, and lists what waits for the turn to end", () => {
    show({ turns: [turn({ end: undefined, how: undefined })] }, {}, { queue: ["and the tests"] });
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(run.stopThread).toHaveBeenCalledWith("t1");
    fireEvent.click(screen.getByRole("button", { name: "Take back" }));
    expect(run.takeBack).toHaveBeenCalledWith("t1", 0);
    expect(box().value).toBe("and the tests");
  });

  it("shows why a message could not be sent, with the message back in it", () => {
    show({}, { draft: "Fix the sync" }, { running: false, error: "env: no such file" });
    expect(screen.getByRole("alert").textContent).toBe("Claude did not start. Your message is back in the box.env: no such file");
    expect(box().value).toBe("Fix the sync");
  });
});

it("the switch says how many threads wait, and remembers the side", () => {
  useThreads.setState({ threads: [info({ stand: "waiting", seen: false })] });
  render(<ModeSwitch place="side" />);
  fireEvent.click(screen.getByRole("button", { name: "Studio, 1 thread waiting" }));
  expect(useSettings.getState().settings.workspace.mode).toBe("studio");
  act(() => useSettings.getState().setMode("terminal"));
});

describe("quitting", () => {
  it("does not ask when no agent works", async () => {
    useThreads.setState({ threads: [info()] });
    expect(await mayEndAgents()).toBe(true);
  });

  it("asks when one does, and quits only on a yes", async () => {
    useThreads.setState({ threads: [info({ stand: "working" })] });
    render(<ThreadDialogs />);
    let first!: Promise<boolean>, second!: Promise<boolean>;
    act(() => { first = mayEndAgents(); });
    expect(screen.getByRole("dialog", { name: "Quit while agents work?" }).textContent).toContain("1 thread will stop");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await first).toBe(false);
    act(() => { second = mayEndAgents(); });
    fireEvent.click(screen.getByRole("button", { name: "Quit" }));
    expect(await second).toBe(true);
  });

  it("leaves no earlier question without an answer", async () => {
    useThreads.setState({ threads: [info({ stand: "waiting" })] });
    render(<ThreadDialogs />);
    let first!: Promise<boolean>;
    act(() => { first = mayEndAgents(); void mayEndAgents(); });
    expect(await Promise.race([first, new Promise((r) => setTimeout(r, 50, "never"))])).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  });
});
