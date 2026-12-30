/* ============================================================
   sparkBook · src/studio/director/ThreadList.tsx
   Every thread over all projects, in one list: what waits for the user
   on top, then the latest. The colour and letters of the project come
   first in a row, since that is what tells threads apart at a glance.
   ============================================================ */
import { memo, useMemo, useState } from "react";
import { projectGitBranches } from "@bridge/commands";
import { basename } from "@store/documents";
import { useProjects } from "@store/projects";
import { inOrder, useThreads, type ThreadInfo } from "@store/threads";
import { ContextMenuRoot, ContextMenuSurface, ContextMenuTrigger, type ContextMenuEntry } from "@ui/ContextMenu";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { ADAPTERS } from "../../agents";
import { avatarIndex, initials } from "@shell/projects/model";
import { isMac } from "@shell/shortcuts";
import { lastTurn, type Step } from "../../agents/thread";
import { useTalks } from "../../agents/runtime";
import { showThread, startThread, threadInTerminal } from "../mode";
import { askToDelete, askToRename } from "./ThreadDialogs";
import { useBranches } from "./useBranches";
import { age, inside, useNow } from "./words";
import "./ThreadList.css";

/** From here on a list is worth searching. */
const MANY = 8;

function Standing({ t, now }: { t: ThreadInfo; now: number }) {
  if (t.stand === "waiting") return <span className="trow__stand is-waiting"><Icon name="shield-check" size={13} />Needs you</span>;
  if (t.stand === "working") return <span className="trow__stand is-working">Working</span>;
  if (!t.seen && t.stand === "failed") return <span className="trow__stand is-failed"><Icon name="warning-circle" size={13} />Failed</span>;
  if (!t.seen) return <span className="trow__stand is-done"><Icon name="check" size={13} />Done</span>;
  return <span className="trow__stand">{age(t.updated, now)}</span>;
}

/** What an agent is doing now, in its own words. */
function useDoing(t: ThreadInfo): string | null {
  return useTalks((s) => {
    if (t.stand !== "working") return null;
    const thread = s.talks[t.id]?.thread;
    const step = thread && lastTurn(thread)?.items.filter((i): i is Step => i.kind === "step" && !i.parent).pop();
    return step ? inside(step.title, t.root) : null;
  });
}

interface RowProps { t: ThreadInfo; project: string; branch: string | null; active: boolean; now: number }

const ThreadRow = memo(function ThreadRow({ t, project, branch, active, now }: RowProps) {
  const doing = useDoing(t);
  const settle = () => useThreads.getState().change(t.id, { settled: !t.settled, seen: true });
  const entries: ContextMenuEntry[] = [
    { id: "terminal", label: "Go on in a terminal", icon: "terminal" },
    { id: "rename", label: "Rename…", icon: "pencil" },
    { id: "settle", label: t.settled ? "Bring back" : "Settle", icon: "archive" },
    { separator: true, id: "s" },
    { id: "delete", label: "Delete…", icon: "trash", destructive: true },
  ];
  const run = (id: string) => {
    if (id === "terminal") void threadInTerminal(t.id);
    else if (id === "rename") askToRename(t.id);
    else if (id === "settle") settle();
    else askToDelete(t.id);
  };
  return (
    <li>
      <ContextMenuRoot>
        <ContextMenuTrigger asChild>
          <div className={`trow ${active ? "is-front" : ""} ${t.seen ? "" : "is-new"}`}>
            <button type="button" className="trow__main" aria-current={active || undefined} title={`${t.title}\n${ADAPTERS[t.agent].name} in ${project}`} onClick={() => showThread(t.id)}>
              <span className="pnav__avatar trow__avatar" data-color={avatarIndex(t.project)} aria-hidden>{initials(project)}</span>
              <span className="trow__title">{t.title}</span>
              <span className="trow__about">
                {doing ? <span className="trow__doing">{doing}</span> : project}
                {branch && !doing && <span className="trow__branch"><Icon name="git-branch" size={11} />{branch}</span>}
              </span>
              <Standing t={t} now={now} />
            </button>
            <button type="button" className="trow__settle" aria-label={t.settled ? "Bring back" : "Settle"} title={t.settled ? "Bring back" : "Settle: put it away"} onClick={settle}>
              <Icon name={t.settled ? "undo" : "archive"} size={14} />
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuSurface entries={entries} onSelect={run} />
      </ContextMenuRoot>
    </li>
  );
});

export const ThreadList = memo(function ThreadList() {
  const threads = useThreads((s) => s.threads);
  const activeId = useThreads((s) => s.activeId);
  const projects = useProjects((s) => s.projects);
  const [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showSettled, setShowSettled] = useState(false);
  const now = useNow(60_000);

  const names = useMemo(() => {
    const known = new Map(projects.map((p) => [p.id, p.name]));
    return new Map(threads.map((t) => [t.project, known.get(t.project) ?? (basename(t.root) || t.root)]));
  }, [projects, threads]);
  const nameOf = (t: ThreadInfo) => names.get(t.project) ?? "";
  const branches = useBranches(useMemo(() => [...new Set(threads.map((t) => t.root))], [threads]), projectGitBranches);

  const filter = only && names.has(only) ? only : null;
  const q = query.trim().toLowerCase();
  const shown = inOrder(threads).filter((t) =>
    (!filter || t.project === filter) && (!q || `${t.title} ${nameOf(t)}`.toLowerCase().includes(q)));
  const open = shown.filter((t) => !t.settled);
  const settled = shown.filter((t) => t.settled);
  const row = (t: ThreadInfo) => (
    <ThreadRow key={t.id} t={t} project={nameOf(t)} branch={branches[t.root] ?? null} active={t.id === activeId} now={now} />
  );

  return (
    <nav className="tlist" aria-label="Threads">
      <button type="button" className="sidebar__search tlist__new" aria-current={activeId === null || undefined} onClick={startThread}>
        <Icon name="plus" size={14} />
        <span>New thread</span>
        <kbd>{isMac ? "⌘N" : "Ctrl N"}</kbd>
      </button>
      {threads.length > 0 && (
        <div className="tlist__head">
          <h2>Agents</h2>
          {names.size > 1 && (
            <DropdownRoot>
              <DropdownTrigger className="tlist__filter">
                <span>{filter ? names.get(filter) : "All projects"}</span>
                <Icon name="chevron-down" size={11} />
              </DropdownTrigger>
              <DropdownContent
                align="end"
                entries={[
                  { id: "", label: "All projects", checked: !filter },
                  { separator: true, id: "s" },
                  ...[...names].map(([id, label]) => ({ id, label, checked: id === filter })),
                ]}
                onSelect={(id) => setOnly(id || null)}
              />
            </DropdownRoot>
          )}
        </div>
      )}
      {threads.length >= MANY && (
        <input
          type="search"
          className="tlist__find"
          placeholder="Find a thread"
          aria-label="Find a thread"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }}
        />
      )}
      <div className="tlist__rows">
        {threads.length === 0 && <p className="tlist__none">Every thread with an agent stays here, from all your projects. Start as many as you like: they work at the same time.</p>}
        {threads.length > 0 && shown.length === 0 && <p className="tlist__none">No thread matches.</p>}
        <ul>{open.map(row)}</ul>
        {settled.length > 0 && (
          <>
            <button type="button" className="tlist__settled" aria-expanded={showSettled} onClick={() => setShowSettled(!showSettled)}>
              <Icon name="chevron-right" size={11} />
              Settled <span>{settled.length}</span>
            </button>
            {showSettled && <ul>{settled.map(row)}</ul>}
          </>
        )}
      </div>
    </nav>
  );
});
