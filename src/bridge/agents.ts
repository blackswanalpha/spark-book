/* ============================================================
   sparkBook · src/bridge/agents.ts
   Typed bridge to the agent host (src-tauri/src/agent.rs), which starts
   coding agents and keeps what was said. A browser tab has no agents.
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri } from "@bridge/commands";
import type { AgentId, Line } from "../agents/thread";

export interface AgentFrame { id: string; /** Number of the first line. */ first: number; lines: Line[] }
export interface OpenedThread { lines: Line[]; /** Number of the next line. */ next: number; running: boolean }

function host<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (!isTauri) return Promise.reject(new Error("Agents need the desktop app."));
  return invoke<T>(cmd, args);
}

/** Where the agent is installed, or null. Any of shell/agents.ts. */
export const agentFind = (agent: string): Promise<string | null> =>
  isTauri ? host<string | null>("agent_find", { agent }) : Promise.resolve(null);
export const agentOpen = (id: string): Promise<OpenedThread> => host("agent_open", { id });
export const agentStart = (id: string, agent: AgentId, args: string[], cwd: string, skip: string[]): Promise<void> =>
  host("agent_start", { id, agent, args, cwd, skip });
export const agentSend = (id: string, text: string): Promise<void> => host("agent_send", { id, text });
/** Let it end by itself, now that nothing more comes. */
export const agentClose = (id: string): Promise<void> => host("agent_close", { id });
export const agentStop = (id: string): Promise<void> => host("agent_stop", { id });
/** End it and throw away what was said. */
export const agentForget = (id: string): Promise<void> => host("agent_forget", { id });

export const onAgentLines = (fn: (frame: AgentFrame) => void): Promise<UnlistenFn> =>
  isTauri ? listen<AgentFrame>("agent://lines", (e) => fn(e.payload)) : Promise.resolve(() => {});
