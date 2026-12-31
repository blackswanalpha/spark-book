/* ============================================================
   sparkBook · src/console/launch.ts
   From the console to a terminal: go on with a session, start a new one,
   go to one that runs. What is started goes into a terminal that nobody
   has used yet, and into a new tab when there is none.
   ============================================================ */
import type { SessionCard, SessionDetail } from "@bridge/console";
import type { AgentId } from "../agents/thread";

/** A command, and the folder it has to run in. */
export interface Errand { cwd: string; name: string; command: string }

/** Runs it in the front project's terminals and brings that one forward.
    Says whether a terminal that was open already could take it. */
export async function run(_errand: Errand): Promise<"unused" | "new"> {
  throw new Error("not written yet");
}

/** "fork" goes on in a copy, and leaves the session itself as it is. */
export type Way = "resume" | "fork";

export function commandFor(_card: Pick<SessionCard, "agent" | "id">, _way: Way): string {
  throw new Error("not written yet");
}

/** Go on with a session. One that runs in a terminal of ours is shown, one
    that a thread holds is taken over from it, and one that runs somewhere
    else is not started a second time: the user is told, and can fork it.
    Tells the user itself when something fails. */
export async function goOn(_card: SessionCard, _way: Way = "resume"): Promise<void> {
  throw new Error("not written yet");
}

/** Each in a terminal of its own, the unused ones first. */
export async function goOnAll(_cards: SessionCard[]): Promise<void> {
  throw new Error("not written yet");
}

/** Start an agent on `prompt`. `worktree` gives it a branch and a folder of
    its own, which only Claude Code can do. */
export async function ask(_agent: AgentId, _prompt: string, _to: { cwd: string; worktree?: boolean }): Promise<void> {
  throw new Error("not written yet");
}

/** Let another agent go on: it is told what the session was about. */
export async function handTo(_card: SessionCard, _detail: SessionDetail, _to: AgentId): Promise<void> {
  throw new Error("not written yet");
}

/** Bring the tab with this terminal of the host to the front. False when
    no project in this window has it. */
export function goToTerminal(_hostId: string): boolean {
  throw new Error("not written yet");
}
