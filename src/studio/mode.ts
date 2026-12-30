/* ============================================================
   sparkBook · src/studio/mode.ts
   Terminal mode or Studio mode, and the ways from one to the other.
   The mode is a setting, so it is the same after a restart.
   ============================================================ */
import { useSettings, type Mode } from "@store/settings";
import { inOrder, nextInNeed, useThreads } from "@store/threads";
import { useTerminal } from "@store/terminal";
import { useDocs } from "@store/documents";
import { useProjects } from "@store/projects";
import { activateProject } from "@shell/projectSession";
import { openPath } from "@shell/openDocument";
import { hostErrorMessage } from "@bridge/checkpoint";
import { ADAPTERS } from "../agents";
import { handOver } from "../agents/runtime";
import { showDirector, useStudio } from "./layout";

export const mode = (): Mode => useSettings.getState().settings.workspace.mode;
export const useStudioMode = () => useSettings((s) => s.settings.workspace.mode === "studio");
export const setMode = (to: Mode) => useSettings.getState().setMode(to);
export const toggleMode = () => setMode(mode() === "studio" ? "terminal" : "studio");

/** Whether threads are on screen. With no file in front they have it all. */
export const seesThreads = () => mode() === "studio" && (useStudio.getState().director || useDocs.getState().active === null);

/** A thread brings its project along, for the media. Terminal mode gets back
    the one that was in front there, unless the user went on in the other. */
let lent: { from: string; to: string | null; file: string | null } | null = null;

async function bringProject(root: string) {
  const front = useProjects.getState().activeId;
  await activateProject(root);
  const { activeId, projects } = useProjects.getState();
  if (activeId === front) return;
  const from = lent && lent.to === front ? lent.from : projects.find((p) => p.id === front)?.rootPath;
  lent = from ? { from, to: activeId, file: useDocs.getState().active } : null;
}

useSettings.subscribe((s, was) => {
  if (s.settings.workspace.mode === was.settings.workspace.mode || s.settings.workspace.mode === "studio") return;
  const back = lent;
  lent = null;
  if (back && useProjects.getState().activeId === back.to && useDocs.getState().active === back.file) {
    void activateProject(back.from).catch(failed("Could not go back to the project"));
  }
});

const failed = (title: string) => (e: unknown) =>
  void window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title, body: hostErrorMessage(e) } }));

/** A file out of a thread, beside it. */
export async function showFile(root: string, path: string) {
  try {
    await activateProject(root);
    await openPath(path);
  } catch (e) { failed("Could not open the file")(e); }
}

/** A shell in `root` that runs `command`, on screen. */
export async function showShell(root: string, name: string, command: string) {
  // This goes to the project of its own accord.
  lent = null;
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

/** Bring a thread to the front, with the project it is about. Null is the
    form for a new one. */
export function showThread(id: string | null) {
  setMode("studio");
  showDirector();
  useThreads.getState().show(id);
  const root = id && useThreads.getState().get(id)?.root;
  if (root) void bringProject(root).catch(failed("Could not open the project"));
}

export const startThread = () => showThread(null);

/** Along the list, as Ctrl+Tab goes along the tabs. */
export function stepThread(by: 1 | -1) {
  const { threads, activeId } = useThreads.getState();
  const open = inOrder(threads.filter((t) => !t.settled));
  if (!open.length) return;
  const at = open.findIndex((t) => t.id === activeId);
  showThread(open[at < 0 ? (by > 0 ? 0 : open.length - 1) : (at + by + open.length) % open.length].id);
}

/** To the next thread that needs an answer or a look. */
export function showNextInNeed(): boolean {
  const { threads, activeId } = useThreads.getState();
  const next = nextInNeed(threads, seesThreads() ? activeId : null);
  if (!next) return false;
  showThread(next.id);
  return true;
}
