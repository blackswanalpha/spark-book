/* ============================================================
   sparkBook · src/shell/desk/Desk.tsx
   Desktop mode: the thread in front, or the form for a new one.
   ============================================================ */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { agentFind } from "@bridge/agents";
import { isTauri, projectGitBranches } from "@bridge/commands";
import { useProjects, type Project } from "@store/projects";
import { useThreads, type ThreadInfo } from "@store/threads";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { ADAPTERS } from "../../agents";
import {
  NO_TALK, adjustThread, newThread, openThread, reply, sendMessage, stopThread, takeBack, useTalks,
} from "../../agents/runtime";
import { isWorking, lastTurn, type Access, type AgentId } from "../../agents/thread";
import { AGENTS } from "../agents";
import { avatarIndex, initials } from "../projects/model";
import { isMac } from "../shortcuts";
import { AskCard } from "./AskCard";
import { AccessChoice, Choice, Composer, modelEntries, modelName, readModel, useModels } from "./Composer";
import { showShell, signIn, threadInTerminal } from "./mode";
import { ThreadBoundary } from "./ThreadBoundary";
import { ThreadDialogs, askToDelete, askToRename } from "./ThreadDialogs";
import { Doing, TurnView } from "./TurnView";
import { useBranches } from "./useBranches";
import "./Desk.css";

/* ---------- A new thread ---------- */

const command = (id: string) => window.dispatchEvent(new CustomEvent("spark:command", { detail: { id } }));

/** Whether the agent is installed. Undefined while that is looked up. */
function useFound(agent: AgentId): [boolean | undefined, () => void] {
  const [found, setFound] = useState<Partial<Record<AgentId, boolean>>>({});
  const look = useCallback(() => {
    agentFind(agent).then((p) => setFound((f) => ({ ...f, [agent]: p !== null })), () => {});
  }, [agent]);
  useEffect(look, [look]);
  return [found[agent], look];
}

/** The projects a thread can be about, open ones first. */
function useRoots(): (Project & { rootPath: string })[] {
  const projects = useProjects((s) => s.projects);
  const openIds = useProjects((s) => s.openIds);
  return useMemo(() => {
    const place = (p: Project) => { const i = openIds.indexOf(p.id); return i < 0 ? openIds.length : i; };
    return projects.filter((p): p is Project & { rootPath: string } => Boolean(p.rootPath))
      .sort((a, b) => place(a) - place(b) || b.lastOpened - a.lastOpened);
  }, [projects, openIds]);
}

function NewThread() {
  const roots = useRoots();
  const front = useProjects((s) => s.activeId);
  const [picked, setPicked] = useState<string | null>(null);
  // Going to another project by key or by search goes to it here too.
  useEffect(() => setPicked(null), [front]);
  const project = roots.find((p) => p.id === (picked ?? front)) ?? roots[0];
  const { agent, model, access } = useThreads((s) => s.last);
  const draft = useThreads((s) => s.draft);
  const { setLast, setDraft } = useThreads.getState();
  const claude = useModels("claude");
  const codex = useModels("codex");
  const models = agent === "claude" ? claude : codex;
  const [found, look] = useFound(agent);
  const branch = useBranches(useMemo(() => (project ? [project.rootPath] : []), [project]), projectGitBranches)[project?.rootPath ?? ""];

  if (!project) {
    return (
      <div className="desk__new">
        <h1>Open a project to start a thread</h1>
        <p className="desk__lead">A thread is a conversation with an agent that works in one project's folder.</p>
        <Button variant="primary" icon="folder" onClick={() => command("file.openFolder")}>Open a folder</Button>
      </div>
    );
  }
  const name = ADAPTERS[agent].name;
  return (
    <div className="desk__new">
      <h1>
        What needs doing in{" "}
        <DropdownRoot>
          <DropdownTrigger className="desk__project" aria-label={`Project: ${project.name}`}>
            <span className="pnav__avatar" data-color={avatarIndex(project.id)} aria-hidden>{initials(project.name)}</span>
            {project.name}
            <Icon name="chevron-down" size={14} />
          </DropdownTrigger>
          <DropdownContent
            entries={[
              ...roots.map((p, i) => ({
                id: p.id, label: p.name, checked: p.id === project.id,
                shortcut: i < 9 && useProjects.getState().openIds.includes(p.id) ? `${isMac ? "⌘" : "Ctrl "}${i + 1}` : undefined,
              })),
              { separator: true, id: "-" },
              { id: "+", label: "Open a folder…", icon: "folder" },
            ]}
            onSelect={(id) => (id === "+" ? command("file.openFolder") : setPicked(id))}
          />
        </DropdownRoot>
        ?
      </h1>
      {found === false && (
        <div className="tnote is-error" role="alert">
          <p>{isTauri ? `sparkBook could not find the ${agent} command. Install it, or pick another agent.` : "Agents need the desktop app."}</p>
          {isTauri && <button type="button" className="desk__link" onClick={look}>Look again</button>}
        </div>
      )}
      <Composer
        draft={draft}
        onDraft={setDraft}
        placeholder={`Ask ${name} to change, explain or check something`}
        disabled={found === false}
        onSend={(text) => void newThread({ project: project.id, root: project.rootPath, agent, model, access }, text)}
      >
        <Choice
          name="Agent and model"
          label={modelName(agent, model, models)}
          entries={[
            ...modelEntries("claude", agent === "claude" ? model : "-", claude),
            { separator: true, id: "s1" },
            ...modelEntries("codex", agent === "codex" ? model : "-", codex),
            { separator: true, id: "s2" },
            ...AGENTS.filter((a) => !(a.id in ADAPTERS)).map((a) => ({ id: `term:${a.id}`, label: a.name, icon: "terminal", hint: "Opens in a terminal" })),
          ]}
          onSelect={(id) => {
            const other = AGENTS.find((a) => id === `term:${a.id}`);
            if (other) void showShell(project.rootPath, other.name, other.command);
            else setLast(readModel(id));
          }}
        />
        <AccessChoice agent={agent} access={access} onChange={(a) => setLast({ access: a })} />
      </Composer>
      <p className="desk__where">{project.rootPath}{branch && <span><Icon name="git-branch" size={12} />{branch}</span>}</p>
    </div>
  );
}

/* ---------- A thread ---------- */

/** Stays at the end while the user is there, and nowhere else. */
function useEnd(what: unknown) {
  const pane = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const stick = useRef(true);
  const go = useCallback(() => {
    const el = pane.current;
    if (el) el.scrollTop = el.scrollHeight;
    stick.current = true;
    setAtEnd(true);
  }, []);
  const onScroll = () => {
    const el = pane.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setAtEnd(stick.current);
  };
  useLayoutEffect(() => { if (stick.current) go(); }, [what, go]);
  // Code is coloured and folds open after it was drawn.
  useEffect(() => {
    const el = pane.current?.firstElementChild;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => { if (stick.current && pane.current) pane.current.scrollTop = pane.current.scrollHeight; });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return { pane, atEnd, go, onScroll };
}

function ThreadView({ info }: { info: ThreadInfo }) {
  const { id, root, agent, model, access } = info;
  const { thread, running, queue, error } = useTalks((s) => s.talks[id]) ?? NO_TALK;
  const models = useModels(agent);
  const { change } = useThreads.getState();
  const name = ADAPTERS[agent].name;
  const working = isWorking(thread);
  const last = lastTurn(thread);
  const ask = thread.asks[0];
  const { pane, atEnd, go, onScroll } = useEnd(thread);

  useEffect(() => {
    void openThread(id);
    const look = () => useThreads.getState().change(id, { seen: true });
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [id]);

  const answered = useRef(new Set<string>());
  const onSignIn = useCallback(() => void signIn(root, agent), [root, agent]);
  const onRetry = useCallback(() => {
    const again = lastTurn(useTalks.getState().talks[id]?.thread ?? NO_TALK.thread)?.asked;
    if (again) void sendMessage(id, again);
  }, [id]);
  // Not taken yet: the first one is on its way, the others wait for the turn.
  const going = working ? [] : queue.slice(0, 1);
  const next = queue.slice(going.length);

  return (
    <div className="desk__thread">
      <div className="desk__scroll" ref={pane} onScroll={onScroll}>
        <div className="desk__col">
          {thread.turns.map((t) => (
            <TurnView key={t.id} turn={t} root={root} waiting={t === last && Boolean(ask)} onSignIn={onSignIn} onRetry={t === last && !queue.length ? onRetry : null} />
          ))}
          {going.map((text) => (
            <article className="turn" key="going">
              <div className="turn__asked">{text}</div>
              <Doing since={info.updated} label={running && thread.ready ? "Sending" : `Starting ${name}`} />
            </article>
          ))}
          {error && <div className="tnote is-error" role="alert"><p>{error}</p></div>}
        </div>
      </div>
      <div className="desk__foot">
        {!atEnd && <button type="button" className="desk__latest" onClick={go}><Icon name="chevron-down" size={12} />Latest</button>}
        {ask && (
          <AskCard
            key={ask.id} ask={ask} name={name} root={root} more={thread.asks.length - 1}
            onReply={(r) => {
              // A second click must not answer the next question.
              if (answered.current.has(ask.id)) return;
              answered.current.add(ask.id);
              reply(id, ask, r);
            }}
          />
        )}
        {next.length > 0 && (
          <ol className="nexts" aria-label="Sent after this turn">
            {next.map((text, i) => (
              <li key={i}>
                <span>{text}</span>
                <button type="button" className="desk__link" onClick={() => change(id, { draft: [takeBack(id, going.length + i), info.draft].filter(Boolean).join("\n\n") })}>Take back</button>
              </li>
            ))}
          </ol>
        )}
        <Composer
          key={id}
          draft={info.draft}
          onDraft={(draft) => change(id, { draft })}
          onSend={(text) => { go(); void sendMessage(id, text); }}
          onStop={() => stopThread(id)}
          working={working || queue.length > 0}
          placeholder={working ? "Say what comes after this" : `Reply to ${name}`}
        >
          <Choice name="Model" label={modelName(agent, model, models)} entries={modelEntries(agent, model, models)} onSelect={(m) => adjustThread(id, { model: readModel(m).model })} />
          <AccessChoice agent={agent} access={access} onChange={(a: Access) => adjustThread(id, { access: a })} />
        </Composer>
      </div>
    </div>
  );
}

/** What can be done with the thread in front, for the title bar. */
export const ThreadActions = memo(function ThreadActions() {
  const id = useThreads((s) => s.activeId);
  const settled = useThreads((s) => s.threads.find((t) => t.id === s.activeId)?.settled ?? false);
  if (!id) return null;
  return (
    <div className="desk__actions">
      <Button size="sm" variant="ghost" icon="terminal" title="Go on with this conversation in a terminal" onClick={() => void threadInTerminal(id)}>Open in terminal</Button>
      <DropdownRoot>
        <DropdownTrigger className="topbar__btn" aria-label="Thread actions"><Icon name="more" size={16} /></DropdownTrigger>
        <DropdownContent
          align="end"
          entries={[
            { id: "rename", label: "Rename…", icon: "pencil" },
            { id: "settle", label: settled ? "Bring back" : "Settle", icon: "archive" },
            { separator: true, id: "s" },
            { id: "delete", label: "Delete…", icon: "trash", destructive: true },
          ]}
          onSelect={(a) => {
            if (a === "rename") askToRename(id);
            else if (a === "delete") askToDelete(id);
            else { useThreads.getState().change(id, { settled: !settled }); if (!settled) useThreads.getState().show(null); }
          }}
        />
      </DropdownRoot>
    </div>
  );
});

export const Desk = memo(function Desk() {
  const info = useThreads((s) => s.threads.find((t) => t.id === s.activeId));
  return (
    <section className="desk" aria-label="Desktop mode">
      {info ? <ThreadBoundary key={info.id} id={info.id}><ThreadView info={info} /></ThreadBoundary> : <NewThread />}
      <ThreadDialogs />
    </section>
  );
});
