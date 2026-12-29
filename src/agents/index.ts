/* sparkBook · src/agents/index.ts · the agents Desktop mode can talk to. */
import { claude } from "./claude";
import { codex } from "./codex";
import { Draft, type Adapter, type AgentId, type Line, type Start, type Thread } from "./thread";

export const ADAPTERS: Record<AgentId, Adapter> = { claude, codex };

/** Read `lines` on top of what was there. `send` is what the agent waits
    for, which only counts while it is running. */
export function readLines(prev: Thread, lines: Line[], adapter: Adapter, start: Start): { thread: Thread; send: string[] } {
  const draft = new Draft(prev);
  const send = lines.flatMap((l) => adapter.read(draft, l, start));
  return { thread: draft.thread, send };
}
