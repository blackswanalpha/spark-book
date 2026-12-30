/* ============================================================
   sparkBook · src/shell/agents.ts
   Shells that start in the open project: a plain one, or one running
   a coding agent. An agent is an ordinary terminal tab, so its bell
   marks the project in the sidebar when it needs an answer.
   ============================================================ */
import { useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { useProjects } from "@store/projects";
import { useTerminal } from "@store/terminal";
import { dirName } from "@store/explorer";
import { nameOf, type Machine } from "@store/environments";
import { sshCommand } from "./ssh";

export interface Agent { id: string; name: string; command: string }

export const AGENTS: readonly Agent[] = [
  { id: "claude", name: "Claude Code", command: "claude" },
  { id: "codex", name: "Codex", command: "codex" },
  { id: "gemini", name: "Gemini CLI", command: "gemini" },
  { id: "opencode", name: "OpenCode", command: "opencode" },
];

/** Where a new shell starts: the project's folder, where its scripts,
    git and agents expect to run. "Open in Terminal" picks another. */
export function shellHome(): string {
  const project = useProjects.getState().active()?.rootPath;
  if (project) return project;
  const root = useExplorer.getState().root;
  if (root) return root;
  const { active, docs } = useDocs.getState();
  const path = active ? docs[active]?.path : null;
  // The host expands "~".
  return path ? dirName(path) : "~";
}

export function newShell() {
  const t = useTerminal.getState();
  t.open();
  t.addSession(shellHome());
}

export function startAgent(agent: Agent) {
  const t = useTerminal.getState();
  t.open();
  t.addSession(shellHome(), { name: agent.name, initialInput: `${agent.command}\r` });
}

/** A shell on another machine, or `agent` in one. As the user, whatever
    Settings say: root has other keys and another ssh config. */
export function openOn(machine: Machine, agent?: Agent) {
  const t = useTerminal.getState();
  t.open();
  t.addSession(shellHome(), {
    name: agent ? `${agent.name} · ${nameOf(machine)}` : nameOf(machine),
    initialInput: `${sshCommand(machine, agent?.command)}\r`,
    privilege: "user",
    remote: true,
  });
}
