/* ============================================================
   sparkBook · src/console/views/now/Ask.tsx
   What should an agent do? Starts one in a terminal.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import type { AgentId } from "../../../agents/thread";
import { ask } from "../../launch";
import { FOCUS_EVENT } from "../../layout";
import { agentName } from "./standing";

const AGENTS: AgentId[] = ["claude", "codex"];
const KEY = "spark.console.agent";

const lastAgent = (): AgentId => {
  try { return AGENTS.find((a) => a === localStorage.getItem(KEY)) ?? "claude"; } catch { return "claude"; }
};

/** What was typed and not sent, by project. The other views take this one
    away, and whoever looks something up there comes back to go on. */
const kept = new Map<string, { text: string; worktree: boolean }>();

export function Ask({ root, inRepo }: { root: string; /** The project lies in a repository. */ inRepo: boolean }) {
  const [form, setForm] = useState(() => kept.get(root) ?? { text: "", worktree: false });
  const [agent, setAgent] = useState(lastAgent);
  const [starting, setStarting] = useState(false);
  const busy = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const change = (to: Partial<typeof form>) => {
    const next = { ...(kept.get(root) ?? form), ...to };
    kept.set(root, next);
    setForm(next);
  };

  useEffect(() => {
    const take = () => field.current?.focus();
    window.addEventListener(FOCUS_EVENT, take);
    return () => window.removeEventListener(FOCUS_EVENT, take);
  }, []);

  const canBranch = inRepo && agent === "claude";
  const start = async () => {
    // A second Enter comes before the first is drawn.
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    try {
      await ask(agent, form.text.trim(), { cwd: root, ...(canBranch && form.worktree && { worktree: true }) });
      // What was typed in the meantime is for the next one.
      if ((kept.get(root)?.text ?? form.text) === form.text) change({ text: "" });
    } catch {
      // The user was told why, and can send it again.
    } finally {
      busy.current = false;
      setStarting(false);
    }
  };

  const choose = (id: string) => {
    const to = AGENTS.find((a) => a === id);
    if (!to) return;
    setAgent(to);
    try { localStorage.setItem(KEY, to); } catch { /* only forgets the choice */ }
  };

  return (
    <form className="nask" onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <div className="nask__field" data-text={form.text}>
        <textarea
          ref={field}
          rows={1}
          value={form.text}
          placeholder="What should an agent do?"
          aria-label="What should an agent do?"
          onChange={(e) => change({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void start();
          }}
        />
      </div>
      <div className="nask__bar">
        <DropdownRoot>
          <DropdownTrigger className="nask__choice" aria-label={`Agent: ${agentName(agent)}`} title="Which agent">
            <span>{agentName(agent)}</span>
            <Icon name="chevron-down" size={10} />
          </DropdownTrigger>
          <DropdownContent entries={AGENTS.map((a) => ({ id: a, label: agentName(a), checked: a === agent }))} onSelect={choose} />
        </DropdownRoot>
        {canBranch && (
          <button
            type="button" role="switch" className="nask__switch" aria-checked={form.worktree}
            title="It works on a new branch in a folder of its own, and leaves your files as they are"
            onClick={() => change({ worktree: !form.worktree })}
          >
            <i aria-hidden />
            Own worktree
          </button>
        )}
        <button
          type="submit" className="nask__start" data-ready={form.text.trim() ? "" : undefined} disabled={starting}
          aria-label={`Start ${agentName(agent)}`} title={`Start ${agentName(agent)} (Enter)`}
        >
          <Icon name="arrow-up" size={15} weight="bold" />
        </button>
      </div>
    </form>
  );
}
