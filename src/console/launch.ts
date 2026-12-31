/* ============================================================
   sparkBook · src/console/launch.ts
   From the console to a terminal: go on with a session, start a new one,
   go to one that runs. What is started goes into a terminal that nobody
   has used yet, and into a new tab when there is none.
   ============================================================ */
import { stat } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { consoleLive, consoleSessions, ptyUse, type LiveAgent, type SessionCard, type SessionDetail, type ShellUse } from "@bridge/console";
import { ptyDefaultShell } from "@bridge/pty";
import { activateProject } from "@shell/projectSession";
import type { TerminalSession } from "@shell/Terminal/sessions";
import { useProjects, type Project } from "@store/projects";
import { hostSession, isUnused, terminalsOf, useTerminal } from "@store/terminal";
import { useThreads } from "@store/threads";
import { setMode } from "@studio/mode";
import { plural } from "@studio/director/words";
import { MAX_COMMAND, quoteArg, type Shell } from "@/content/clips";
import { ADAPTERS } from "../agents";
import { handOver, openThread, useTalks } from "../agents/runtime";
import type { AgentId } from "../agents/thread";
import { makeWay } from "./layout";
import { keyOf } from "./model";
import { agentName } from "./views/now/standing";

/* ---------- Telling the user ---------- */

const toast = (kind: "error" | "info" | "success", title: string, body?: string) =>
  void window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));

/** Nothing was started, for a reason that has a title of its own. */
class Refused extends Error {
  constructor(readonly title: string, body: string) { super(body); }
}
const failed = (title: string, e: unknown) => toast("error", e instanceof Refused ? e.title : title, hostErrorMessage(e));

/* ---------- Terminals ---------- */

/** A command, and the folder it has to run in. */
export interface Errand { cwd: string; name: string; command: string }

/** The terminal to take over: the one in front, if nobody has used it. */
function unused(uses: readonly ShellUse[]): TerminalSession | undefined {
  const t = useTerminal.getState();
  const free = t.sessions.filter((s) => isUnused(t, s, uses));
  return free.find((s) => s.id === t.activeId) ?? free[0];
}

/** The keyboard goes to the terminal in this tab. A new one takes it by
    itself, but one that was on screen already does not. */
const giveKeys = (id: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[id="term-panel-${id}"] .tv__screen`)?.focus({ preventScroll: true }));

/** Runs the errand in a terminal of `project`, and says in which tab. */
async function launch({ cwd, name, command }: Errand, project: Project | null): Promise<{ tab: string; how: "unused" | "new" }> {
  setMode("terminal");
  // Also when it is in front: leaving the Studio can bring back another.
  if (project) await activateProject(project.rootPath);
  // Without an answer no terminal is known to be unused.
  const uses = await ptyUse().catch((): ShellUse[] => []);
  if (project && useTerminal.getState().project !== project.id) throw new Error(`${project.name} is no longer in front.`);
  // Nothing waits from here on, so no other call can find the same terminal.
  const tab = unused(uses);
  const input = { name, initialInput: `${command}\r` };
  const t = useTerminal.getState();
  if (tab) {
    t.takeSession(tab.id, { cwd, ...input });
  } else {
    t.open();
    t.addSession(cwd, { ...input, once: true, privilege: "user" });
  }
  const id = useTerminal.getState().activeId as string;
  makeWay();
  giveKeys(id);
  return { tab: id, how: tab ? "unused" : "new" };
}

const front = () => useProjects.getState().active();

/** Runs it in the front project's terminals and brings that one forward.
    Says whether a terminal that was open already could take it. */
export const run = async (errand: Errand): Promise<"unused" | "new"> => (await launch(errand, front())).how;

/** The first tab that `is` says yes to, in whichever project it is. */
function findTab(is: (s: TerminalSession) => boolean): { project: string; id: string } | null {
  const t = useTerminal.getState();
  for (const project of [t.project, ...Object.keys(t.parked)]) {
    const tab = terminalsOf(t, project).sessions.find(is);
    if (tab) return { project, id: tab.id };
  }
  return null;
}

async function showTab({ project, id }: { project: string; id: string }) {
  setMode("terminal");
  const home = useProjects.getState().get(project);
  if (home) await activateProject(home.rootPath);
  const t = useTerminal.getState();
  if (t.project !== project) return;
  t.open();
  t.setActiveSession(id);
  makeWay();
  giveKeys(id);
}

/** Bring the tab with this terminal of the host to the front. False when
    no project in this window has it. */
export function goToTerminal(hostId: string): boolean {
  const tab = findTab((s) => hostSession(useTerminal.getState(), s) === hostId);
  if (tab) void showTab(tab).catch((e) => failed("Could not go to the terminal", e));
  return tab !== null;
}

async function needsFolder(cwd: string, why = "") {
  if (!(await stat(cwd).then((s) => s.isDir, () => false))) throw new Refused("The folder is gone", `${cwd} is no longer there.${why}`);
}

/* ---------- Sessions ---------- */

/** "fork" goes on in a copy, and leaves the session itself as it is. */
export type Way = "resume" | "fork";

export function commandFor({ agent, id }: Pick<SessionCard, "agent" | "id">, way: Way): string {
  // It is typed into a shell. A dash in front would make an option of it.
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id)) throw new Error("This session has a name that cannot be typed safely.");
  if (way === "resume") return ADAPTERS[agent].terminal(id);
  return agent === "claude" ? `${ADAPTERS.claude.terminal(id)} --fork-session` : `codex fork ${id}`;
}

const programOf = (c: SessionCard, live: readonly LiveAgent[]) => live.find((l) => l.agent === c.agent && l.session === c.id);
const threadOf = (c: SessionCard) => useThreads.getState().threads.find((t) => t.agent === c.agent && t.session === c.id);
/** The thread of the Studio whose program has this session open. */
const holderOf = (c: SessionCard) => {
  const thread = threadOf(c);
  return thread && useTalks.getState().talks[thread.id]?.running ? thread : undefined;
};
/** Wherever they are: one can have gone to another folder since it started. */
const everyAgent = () => consoleLive("/");

/** Sessions on their way into a terminal, so that a second click does not
    open one again. */
const starting = new Set<string>();
/** The host sees an agent some seconds after it was started, and on some
    systems never. Its session is known by the tab it was given too. */
const begun = new Map<string, { tab: string; turn: number; at: number }>();
const UNSEEN = 20_000;
/** The tab that this session was started in, while it can still be open there. */
function begunIn(c: SessionCard, uses: readonly ShellUse[] | null) {
  const b = begun.get(keyOf(c));
  const tab = b ? findTab((s) => s.id === b.tab && s.restartKey === b.turn) : null;
  if (!b || !tab || !uses || Date.now() - b.at < UNSEEN) return tab;
  const t = useTerminal.getState();
  const host = terminalsOf(t, tab.project).sessions.filter((s) => s.id === tab.id).map((s) => hostSession(t, s))[0];
  const use = uses.find((u) => u.id === host);
  // Where the program has no name it is taken for the agent.
  return use?.busy && (use.program === null || use.program === c.agent) ? tab : null;
}
const usesNow = () => ptyUse().catch(() => null);

/** The command, once it is known that it can run. */
async function ready(card: SessionCard, way: Way): Promise<string> {
  const command = commandFor(card, way);
  await needsFolder(card.cwd, " A session only goes on in the folder it was started in.");
  return command;
}

async function start(card: SessionCard, way: Way, project: Project | null) {
  const command = await ready(card, way);
  const { tab } = await launch({ cwd: card.cwd, name: card.title, command }, project);
  const turn = useTerminal.getState().sessions.find((s) => s.id === tab)?.restartKey ?? 0;
  if (way === "resume") begun.set(keyOf(card), { tab, turn, at: Date.now() });
}

/** Shows a session that is open already, or tells where it is. False when it
    can be started, which for one that a thread holds is after that let go. */
async function isOpen(card: SessionCard): Promise<boolean> {
  const [all, uses] = await Promise.all([everyAgent(), usesNow()]);
  const live = programOf(card, all);
  if (live?.terminal && goToTerminal(live.terminal)) return true;
  // Whether a thread still has its program is known once it was read.
  const known = threadOf(card);
  if (known) await openThread(known.id);
  const thread = holderOf(card);
  if (thread) {
    // The thread keeps its program when nothing can follow it.
    await ready(card, "resume");
    await handOver(thread.id);
    return false;
  }
  if (live) {
    const where = live.terminal ? "in another window of sparkBook"
      : `${live.attended ? "outside sparkBook" : "in the background"}, in ${live.cwd} (process ${live.pid})`;
    toast("info", "This session is open already", `It runs ${where}. Fork goes on with a copy of it here.`);
    return true;
  }
  const tab = begunIn(card, uses);
  if (tab) await showTab(tab);
  return tab !== null;
}

/** Go on with a session. One that runs in a terminal of ours is shown, one
    that a thread holds is taken over from it, and one that runs somewhere
    else is not started a second time: the user is told, and can fork it.
    Tells the user itself when something fails. */
export async function goOn(card: SessionCard, way: Way = "resume"): Promise<void> {
  const project = front();
  const key = keyOf(card);
  if (way === "resume" && starting.has(key)) return;
  try {
    if (way === "resume") {
      starting.add(key);
      if (await isOpen(card)) return;
    }
    await start(card, way, project);
  } catch (e) {
    failed("Could not go on with the session", e);
  } finally {
    if (way === "resume") starting.delete(key);
  }
}

/** Go on with the latest session of the project in front that does not run. */
export async function resumeLast(): Promise<void> {
  const root = front()?.rootPath;
  if (!root) return;
  try {
    const [cards, live] = await Promise.all([consoleSessions(root), everyAgent()]);
    const last = cards.find((c) => !programOf(c, live) && !holderOf(c));
    if (last) await goOn(last);
    else toast("info", "There is no session to go on with", cards.length ? "All of them run already." : "No agent was started in this project yet.");
  } catch (e) {
    failed("Could not read the sessions", e);
  }
}

/** More at once would keep the computer from doing anything else. */
const AT_ONCE = 6;

/** Each in a terminal of its own, the unused ones first. */
export async function goOnAll(cards: SessionCard[]): Promise<void> {
  const project = front();
  const left = new Map<string, string[]>();
  let started = 0;
  try {
    const [live, uses] = await Promise.all([everyAgent(), usesNow()]);
    for (const card of cards) {
      let why: string | null = null;
      const key = keyOf(card);
      if (programOf(card, live) || holderOf(card) || starting.has(key) || begunIn(card, uses)) why = "Running already";
      else if (started === AT_ONCE) why = `Only ${AT_ONCE} start at a time`;
      else {
        starting.add(key);
        try {
          await start(card, "resume", project);
          started++;
        } catch (e) {
          why = e instanceof Refused ? e.title : hostErrorMessage(e).replace(/\.$/, "");
        } finally {
          starting.delete(key);
        }
      }
      if (why) left.set(why, [...(left.get(why) ?? []), card.title]);
    }
  } catch (e) {
    return failed("Could not start the sessions", e);
  }
  const names = (titles: string[]) => (titles.length > 3 ? `${titles.slice(0, 3).join(", ")} and ${titles.length - 3} more` : titles.join(", "));
  const body = [...left].map(([why, titles]) => `${why}: ${names(titles)}.`).join(" ");
  if (!body) return toast("success", `${plural(started, "session")} started`);
  toast("info", `${started} of ${plural(cards.length, "session")} started`, body);
}

/* ---------- Prompts ---------- */

/** One line of text. It is typed, so a line break would send half of it and
    any other control character would act as a key. */
const oneLine = (text: string) =>
  text.split(/[\t-\r\u2028\u2029]+/)
    // eslint-disable-next-line no-control-regex
    .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim())
    .filter(Boolean).join(" ");

/** The line that starts `agent` on `prompt`, which is one line. */
function startLine(agent: AgentId, prompt: string, worktree: boolean, shell: Exclude<Shell, "cmd">): string {
  // Alone, a word such as "update" is a command of the agent, also after `--`.
  const words = /\s/.test(prompt) ? prompt : `${prompt} `;
  // Without `--` a dash in front makes an option of the prompt, and
  // `--worktree` takes it for the name of the worktree.
  return [agent, worktree && "--worktree", prompt && `-- ${quoteArg(words, shell)}`].filter(Boolean).join(" ");
}

const fits = (line: string) => new TextEncoder().encode(line).length < MAX_COMMAND;

/** Which quotes the user's shell reads. Null for the prompt of Windows,
    where none of them are safe. */
async function shellForQuotes(): Promise<"posix" | "powershell" | null> {
  const program = await ptyDefaultShell().catch(() => "");
  if (/pwsh|powershell/i.test(program)) return "powershell";
  return /Windows/i.test(navigator.userAgent) ? null : "posix";
}

async function begin(agent: AgentId, prompt: string, to: { cwd: string; name: string; worktree?: boolean }) {
  const project = front();
  try {
    if (to.worktree && agent !== "claude") throw new Refused(`${agentName(agent)} cannot make a worktree`, "Choose Claude Code, or start it in the project's own folder.");
    const shell = prompt ? await shellForQuotes() : "posix";
    if (!shell) throw new Refused("The prompt cannot be typed here", "Start the agent without one, or make PowerShell the shell that terminals open.");
    const command = startLine(agent, prompt, to.worktree === true, shell);
    if (!fits(command)) throw new Refused("The prompt is too long", `A terminal takes ${MAX_COMMAND.toLocaleString()} characters at a time. Put the long part in a file, and name the file in the prompt.`);
    await needsFolder(to.cwd);
    await launch({ cwd: to.cwd, name: to.name, command }, project);
  } catch (e) {
    failed(`Could not start ${agentName(agent)}`, e);
    throw e;
  }
}

/** Start an agent on `prompt`. `worktree` gives it a branch and a folder of
    its own, which only Claude Code can do. When nothing was started the user
    has been told why, and it rejects so that the prompt can be kept. */
export async function ask(agent: AgentId, prompt: string, to: { cwd: string; worktree?: boolean }): Promise<void> {
  const text = oneLine(prompt);
  await begin(agent, text, { ...to, name: text ? cut(text, 40) : agentName(agent) });
}

/** `text` in `room` characters, cut between two words. */
function cut(text: string, room: number): string {
  if (text.length <= room) return text;
  const some = text.slice(0, room + 1);
  const end = some.lastIndexOf(" ");
  return `${(end > 0 ? some.slice(0, end) : some.slice(0, room).replace(/[\ud800-\udbff]$/, "")).replace(/[\s,.;:]+$/, "")}…`;
}

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** What the next agent is told about a session, its long parts in `room`
    characters each. */
export function handoverText(card: SessionCard, detail: SessionDetail, room = 1200): string {
  const last = <T,>(all: readonly T[]): T | undefined => all[all.length - 1];
  const part = (says: string, text: string | null | undefined) => {
    const line = oneLine(text ?? "");
    return line && sentence(`${says}: ${cut(line, room)}`);
  };
  const home = `${card.cwd.replace(/\/$/, "")}/`;
  let files = "";
  let named = 0;
  for (const { path } of detail.files) {
    const name = oneLine(path.startsWith(home) ? path.slice(home.length) : path);
    if (named && files.length + name.length > room) break;
    files += `${named ? ", " : ""}${name}`;
    named++;
  }
  const more = detail.files.length - named;
  return [
    sentence(`Another agent, ${agentName(card.agent)}, worked on this before you: ${cut(oneLine(card.title), 200)}`),
    `It worked in ${oneLine(card.cwd)}${card.branch ? `, on the branch ${oneLine(card.branch)}` : ""}.`,
    part("Where it said things stand", last(detail.recaps)?.text ?? card.recap),
    part("What I asked it last", last(detail.prompts)?.text ?? card.lastPrompt),
    files && `Files it changed: ${files}${more ? ` and ${more} more` : ""}.`,
    "First look at the state of the repository, then go on with the work.",
  ].filter(Boolean).join(" ");
}

/** Let another agent go on: it is told what the session was about. */
export async function handTo(card: SessionCard, detail: SessionDetail, to: AgentId): Promise<void> {
  let room = 1200;
  let text = handoverText(card, detail, room);
  // How much quoting adds depends on the words.
  while (room > 50 && !fits(startLine(to, text, false, "posix"))) text = handoverText(card, detail, (room = Math.floor(room * 0.85)));
  await begin(to, text, { cwd: card.cwd, name: card.title });
}
