/* ============================================================
   sparkBook · src/shell/desk/mode.ts
   Terminal mode or Desktop mode, and the ways from one to the other.
   The mode is a setting, so it is the same after a restart.
   ============================================================ */
import { useSettings, type Mode } from "@store/settings";
import { inOrder, nextInNeed, useThreads } from "@store/threads";
import { useTerminal } from "@store/terminal";
import { activateProject } from "@shell/projectSession";
import { openPath } from "@shell/openDocument";
import { hostErrorMessage } from "@bridge/checkpoint";
import { ADAPTERS } from "../../agents";
import { handOver } from "../../agents/runtime";

export const mode = (): Mode => useSettings.getState().settings.workspace.mode;
export const useDesktop = () => useSettings((s) => s.settings.workspace.mode === "desktop");
export const setMode = (to: Mode) => useSettings.getState().setMode(to);
export const toggleMode = () => setMode(mode() === "desktop" ? "terminal" : "desktop");

const failed = (title: string) => (e: unknown) =>
  void window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title, body: hostErrorMessage(e) } }));

/** A file out of a thread, in the editor of its project. */
export async function showFile(root: string, path: string) {
  try {
    setMode("terminal");
    await activateProject(root);
    await openPath(path);
  } catch (e) { failed("Could not open the file")(e); }
}

/** A shell in `root` that runs `command`, on screen. */
export async function showShell(root: string, name: string, command: string) {
  setMode("terminal");
  await activateProject(root);
  const t = useTerminal.getState();
  t.open();
  t.addSession(root, { name, initialInput: `${command}\r` });
}

/** Go on with a thread in a terminal. */
export async function threadInTerminal(id: string) {
  const info = useThreads.getState().get(id);
  if (!info) return;
  try {
    const command = await handOver(id);
    await showShell(info.root, info.title, command ?? info.agent);
  } catch (e) { failed("Could not go on in a terminal")(e); }
}

export const signIn = (root: string, agent: keyof typeof ADAPTERS) =>
  showShell(root, `${ADAPTERS[agent].name} sign in`, ADAPTERS[agent].signIn).catch(failed("Could not open a terminal"));

export function startThread() {
  setMode("desktop");
  useThreads.getState().show(null);
}

/** Along the list, as Ctrl+Tab goes along the tabs. */
export function stepThread(by: 1 | -1) {
  const { threads, activeId, show } = useThreads.getState();
  const open = inOrder(threads.filter((t) => !t.settled));
  if (!open.length) return;
  const at = open.findIndex((t) => t.id === activeId);
  setMode("desktop");
  show(open[at < 0 ? (by > 0 ? 0 : open.length - 1) : (at + by + open.length) % open.length].id);
}

/** To the next thread that needs an answer or a look. */
export function showNextInNeed(): boolean {
  const { threads, activeId, show } = useThreads.getState();
  const next = nextInNeed(threads, mode() === "desktop" ? activeId : null);
  if (!next) return false;
  setMode("desktop");
  show(next.id);
  return true;
}
