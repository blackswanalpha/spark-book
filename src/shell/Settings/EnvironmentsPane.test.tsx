import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Checked } from "@bridge/environments";

const host = vi.hoisted(() => ({
  found: {} as Record<string, string>,
  hosts: [] as string[],
  asked: [] as { host: string; answer: (c: Checked) => void }[],
}));
vi.mock("@bridge/agents", async (real) => ({ ...(await real<object>()), agentFind: async (id: string) => host.found[id] ?? null }));
vi.mock("@bridge/environments", () => ({
  envLocal: async () => ({ name: "workbench", os: "Ubuntu 24.04.2 LTS" }),
  envHosts: async () => host.hosts,
  envCheck: (m: { host: string }) => new Promise((answer) => { host.asked.push({ host: m.host, answer }); }),
}));

import { ThemeProvider } from "@theme/ThemeProvider";
import { useEnvironments, type Machine } from "@store/environments";
import { useSettings } from "@store/settings";
import { useTerminal } from "@store/terminal";
import { SettingsDialog } from "./SettingsDialog";

beforeAll(() => {
  window.matchMedia ??= (() => ({
    matches: false, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

const machine = (over: Partial<Machine> = {}): Machine =>
  ({ id: "m1", host: "build.example.com", user: "dev", port: 2222, folder: null, name: "Build box", pinned: false, ...over });

/** Settings as the app holds it, which can be closed. */
function Settings() {
  const [shown, setShown] = useState(true);
  return <ThemeProvider><SettingsDialog open={shown} onOpenChange={setShown} /></ThemeProvider>;
}

async function open(machines: Machine[] = []) {
  useEnvironments.setState({ machines, checks: {} });
  render(<Settings />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Environments" })); });
}
const pane = () => within(screen.getByRole("region", { name: "Environments" }));
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const names = () => [...document.querySelectorAll(".envs__list .env__name")].map((e) => e.textContent);
const shells = () => useTerminal.getState().sessions;
/** A sheet that is still there holds the keyboard, and the terminal would not get it. */
async function shellAfterSettings() {
  await waitFor(() => expect(document.querySelector(".settings")).toBeNull());
  await waitFor(() => expect(shells()).toHaveLength(1));
  expect(useSettings.getState().settings.workspace.mode).toBe("terminal");
  expect(useTerminal.getState().isOpen).toBe(true);
}

/** As a user does it with the keyboard, who is on the button by then. */
function openMenu(button: string) {
  const el = screen.getByRole("button", { name: button });
  act(() => el.focus());
  fireEvent.keyDown(el, { key: "Enter" });
}
async function choose(button: string, item: string) {
  openMenu(button);
  const entry = await screen.findByRole("menuitem", { name: item });
  await act(async () => { fireEvent.click(entry); });
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(host, { found: { claude: "/opt/tools/claude" }, hosts: [], asked: [] });
  useTerminal.getState().reset();
  useSettings.getState().setMode("desktop");
  useSettings.getState().setTerminal({ defaultPrivilege: "user" });
});
afterEach(cleanup);

describe("the section", () => {
  it("comes right after Appearance and has nothing to reset", async () => {
    await open([machine()]);
    const sections = within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button");
    expect(sections.map((b) => b.textContent)).toEqual(["Appearance", "Environments", "Editor", "Terminal"]);
    expect(pane().queryByText("Reset")).toBeNull();
    fireEvent.click(sections[0]);
    expect(screen.getByText("Reset")).toBeTruthy();
  });
});

describe("this computer", () => {
  it("says what it is, and which agents are there and which are not", async () => {
    await open();
    expect(pane().getByText("workbench")).toBeTruthy();
    expect(pane().getByText(/This computer · Ubuntu 24\.04\.2 LTS · sparkBook \d/)).toBeTruthy();
    const agents = within(pane().getByRole("list", { name: "Agents on this computer" })).getAllByRole("listitem");
    expect(agents.map((li) => li.textContent)).toEqual(["Claude Code/opt/tools/claude", "CodexNot installed", "Gemini CLINot installed", "OpenCodeNot installed"]);
  });

  it("opens a shell, out of Desktop mode as well", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Open terminal on this computer" }));
    expect(shells()).toHaveLength(0);
    await shellAfterSettings();
    expect(shells()[0].initialInput).toBeUndefined();
  });

  it("starts an agent that is installed and offers no other", async () => {
    await open();
    openMenu("Start an agent on this computer");
    expect((await screen.findByRole("menuitem", { name: /Codex/ })).getAttribute("aria-disabled")).toBe("true");
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Claude Code" })); });
    await shellAfterSettings();
    expect(shells()[0].initialInput).toBe("claude\r");
  });
});

describe("adding a machine", () => {
  const add = () => fireEvent.click(pane().getByRole("button", { name: "Add machine" }));

  it("saves it, checks it and says what is there", async () => {
    await open();
    expect(pane().getByText(/No machines yet/)).toBeTruthy();
    add();
    type(/^Host/, "dev@build.example.com:2222");
    type(/^Name/, "Build box");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.queryByRole("form", { name: "Add a machine" })).toBeNull();
    expect(names()).toEqual(["Build box"]);
    expect(pane().getByText("SSH dev@build.example.com:2222")).toBeTruthy();
    expect(pane().getByText("Checking…")).toBeTruthy();
    expect(host.asked.map((a) => a.host)).toEqual(["build.example.com"]);
    await act(async () => host.asked[0].answer({ state: "connected", os: "Debian 12", agents: ["claude", "codex"] }));
    expect(pane().getByText("Connected")).toBeTruthy();
    expect(pane().getByText("Debian 12 · Claude Code, Codex")).toBeTruthy();
  });

  it("says what is wrong at the field, and saves nothing", async () => {
    await open();
    add();
    for (const [field, value, problem] of [[/^Host/, "", "Enter a host."], [/^Host/, "-oProxyCommand=x", /A host has only/], [/^Port/, "70000", /1 to 65535/]] as const) {
      type(field, value);
      if (field.source === "^Port") type(/^Host/, "build.example.com");
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(screen.getByRole("alert").textContent).toMatch(problem);
      expect(document.activeElement).toBe(screen.getByLabelText(field));
      expect(screen.getByLabelText(field).getAttribute("aria-invalid")).toBe("true");
    }
    expect(useEnvironments.getState().machines).toEqual([]);
    expect(host.asked).toEqual([]);
  });

  it("suggests the hosts of the ssh config that are not here yet", async () => {
    host.hosts = ["build", "gpu-1", "gpu-2", "lab"];
    await open([machine({ host: "lab" })]);
    await act(async () => add());
    const offered = () => within(screen.getByRole("group", { name: "From your SSH config" })).getAllByRole("button").map((b) => b.textContent);
    expect(offered()).toEqual(["build", "gpu-1", "gpu-2"]);
    type(/^Host/, "GPU");
    expect(offered()).toEqual(["gpu-1", "gpu-2"]);
    fireEvent.click(screen.getByRole("button", { name: "gpu-2" }));
    expect((screen.getByLabelText(/^Host/) as HTMLInputElement).value).toBe("gpu-2");
    expect(document.activeElement).toBe(screen.getByLabelText(/^Host/));
  });

  it("is given up with Escape, and Settings stay", async () => {
    await open();
    add();
    fireEvent.keyDown(screen.getByLabelText(/^Host/), { key: "Escape" });
    expect(screen.queryByRole("form", { name: "Add a machine" })).toBeNull();
    expect(document.querySelector(".settings")?.getAttribute("data-state")).toBe("open");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.querySelector(".settings")?.getAttribute("data-state")).not.toBe("open");
  });
});

describe("a machine", () => {
  it("is checked only when the user asks", async () => {
    await open([machine()]);
    expect(pane().getByText("Not checked")).toBeTruthy();
    expect(host.asked).toEqual([]);
    const button = screen.getByRole("button", { name: "Check Build box" });
    act(() => button.focus());
    fireEvent.click(button);
    fireEvent.click(button);
    expect(host.asked).toHaveLength(1);
    expect(document.activeElement).toBe(button);
    await act(async () => host.asked[0].answer({ state: "failed", why: "signIn", said: "dev@build.example.com: Permission denied (publickey)." }));
    expect(pane().getByText("Could not connect")).toBeTruthy();
    expect(pane().getByText(/Open a terminal to sign in with a password/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check Build box" }));
    await act(async () => host.asked[1].answer({ state: "failed", why: "other", said: "Connection reset by peer" }));
    expect(pane().getByText("ssh says: Connection reset by peer")).toBeTruthy();
  });

  it("opens ssh in a terminal, as the user even when shells open as root", async () => {
    useSettings.getState().setTerminal({ defaultPrivilege: "root" });
    await open([machine()]);
    fireEvent.click(screen.getByRole("button", { name: "Open terminal on Build box" }));
    await shellAfterSettings();
    expect(shells()).toMatchObject([{ name: "Build box", initialInput: "ssh -p 2222 dev@build.example.com\r", privilege: "user" }]);
  });

  it("starts an agent there, and none that a check did not find", async () => {
    await open([machine({ folder: "~/work" })]);
    act(() => useEnvironments.setState({ checks: { m1: { state: "connected", os: "Debian 12", agents: ["codex"] } } }));
    openMenu("Start an agent on Build box");
    expect((await screen.findByRole("menuitem", { name: /Claude Code/ })).textContent).toContain("Not found there");
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Codex" })); });
    await shellAfterSettings();
    expect(shells()[0]).toMatchObject({ name: "Codex · Build box", initialInput: "ssh -t -p 2222 dev@build.example.com 'cd ~/work && exec $SHELL -lic codex'\r" });
  });

  it("comes first when it is pinned", async () => {
    await open([machine(), machine({ id: "m2", name: "Lab" })]);
    expect(pane().queryByText("Pinned")).toBeNull();
    await choose("More for Lab", "Pin");
    await waitFor(() => expect(names()).toEqual(["Lab", "Build box"]));
    expect([...document.querySelectorAll(".envs__group")].map((h) => h.textContent)).toEqual(["Pinned", "Other machines"]);
    await choose("More for Lab", "Unpin");
    await waitFor(() => expect(pane().queryByText("Pinned")).toBeNull());
  });

  it("takes a new name on Enter and keeps the old one on Escape", async () => {
    await open([machine()]);
    await choose("More for Build box", "Rename");
    const field = () => screen.findByLabelText("Machine name");
    fireEvent.change(await field(), { target: { value: "Forge" } });
    fireEvent.keyDown(await field(), { key: "Enter" });
    expect(names()).toEqual(["Forge"]);
    await choose("More for Forge", "Rename");
    fireEvent.change(await field(), { target: { value: "Other" } });
    fireEvent.keyDown(await field(), { key: "Escape" });
    expect(names()).toEqual(["Forge"]);
    expect(document.querySelector(".settings")?.getAttribute("data-state")).toBe("open");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More for Forge" }));
  });

  it("is removed only after the user says so", async () => {
    await open([machine()]);
    await choose("More for Build box", "Remove…");
    const ask = async (button: string) => within(await screen.findByRole("group", { name: "Remove Build box" })).getByRole("button", { name: button });
    const cancel = await ask("Cancel");
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(names()).toEqual(["Build box"]);
    await choose("More for Build box", "Remove…");
    fireEvent.click(await ask("Remove"));
    expect(names()).toEqual([]);
    expect(pane().getByText(/No machines yet/)).toBeTruthy();
  });
});
