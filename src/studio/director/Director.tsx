/* ============================================================
   sparkBook · src/studio/director/Director.tsx
   The agent beside the stage: the thread in front, or the form for a new
   one. The same panel fills the window while nothing is on the stage.
   ============================================================ */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { agentFind } from "@bridge/agents";
import { isTauri, projectGitBranches } from "@bridge/commands";
import { useProjects, type Project } from "@store/projects";
import { hostErrorMessage } from "@bridge/checkpoint";
import { useDocs } from "@store/documents";
import { inOrder, useThreads, type ThreadInfo } from "@store/threads";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { ADAPTERS } from "../../agents";
import {
  NO_TALK, adjustThread, newThread, openThread, reply, sendMessage, stopThread, takeBack, useTalks,
} from "../../agents/runtime";
import { isWorking, lastTurn, type Access, type AgentId } from "../../agents/thread";
import { AGENTS } from "@shell/agents";
import { avatarIndex, initials } from "@shell/projects/model";
import { isMac } from "@shell/shortcuts";
import { AskCard } from "./AskCard";
import { AccessChoice, Choice, Composer, ModelChoice } from "./Composer";
import { focusBox } from "../focus";
import { asksFor, kindOf, nameOf } from "../kinds";
import { useMedia } from "../library/media";
import { Tile } from "../library/Tile";
import { splitMarks, useMarks } from "../marks";
import { showShell, showThread, signIn, startThread, threadInTerminal } from "../mode";
import { prepare, prepareAgain } from "../send";
import { ThreadBoundary } from "./ThreadBoundary";
import { askToDelete, askToRename } from "./ThreadDialogs";
import { Asked, Doing, TurnView } from "./TurnView";
import { useBranches } from "./useBranches";
import "./Director.css";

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

/** What comes back stands before what was typed in the meantime. */
const joined = (...texts: string[]) => texts.filter((t) => t.trim()).join("\n\n");

/** Send what was typed with what it is about. It comes back when it cannot go. */
function useSend(root: string | undefined, giveBack: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const send = async (text: string, go: (said: string) => Promise<unknown>, make = prepare) => {
    if (!root) return;
    setBusy(true);
    try {
      await go(await make(text, root));
    } catch (e) {
      giveBack(text);
      window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: "The message was not sent", body: hostErrorMessage(e) } }));
    } finally {
      setBusy(false);
    }
  };
  return { busy, send };
}

/** Files that show what they are. */
const pictured = (path: string) => /^(video|image|model|audio)$/.test(kindOf(path) ?? "") || /\.pdf$/i.test(path);

/** What was made last, to go on with. */
function Recent({ root }: { root: string }) {
  const { media } = useMedia(root);
  const latest = (media ?? []).filter((m) => pictured(m.path)).slice(0, 4);
  if (!latest.length) return null;
  return (
    <section className="recent" aria-label="Made last">
      <h2>Or go on with</h2>
      <div>{latest.map((m) => <Tile key={m.path} file={m} />)}</div>
    </section>
  );
}

function NewThread({ docked }: { docked: boolean }) {
  const roots = useRoots();
  const front = useProjects((s) => s.activeId);
  const [picked, setPicked] = useState<string | null>(null);
  // Going to another project by key or by search goes to it here too.
  useEffect(() => setPicked(null), [front]);
  const project = roots.find((p) => p.id === (picked ?? front)) ?? roots[0];
  const { agent, model, access } = useThreads((s) => s.last);
  const draft = useThreads((s) => s.draft);
  const { setLast, setDraft } = useThreads.getState();
  const [found, look] = useFound(agent);
  const stage = useDocs((s) => (s.active ? s.docs[s.active]?.path ?? null : null));
  const { busy, send } = useSend(project?.rootPath, (text) => setDraft(joined(text, useThreads.getState().draft)));
  const marked = useMarks((s) => s.marks.some((m) => m.path === stage && m.part));
  const branch = useBranches(useMemo(() => (project ? [project.rootPath] : []), [project]), projectGitBranches)[project?.rootPath ?? ""];

  if (!project) {
    return (
      <div className="director__new">
        <h1>Open a project to start</h1>
        <p className="director__lead">Agents work in a project's folder. What they make there shows here.</p>
        <Button variant="primary" icon="folder" onClick={() => command("file.openFolder")}>Open a folder</Button>
      </div>
    );
  }
  const name = ADAPTERS[agent].name;
  const chooseProject = (
    <DropdownRoot>
      <DropdownTrigger className="director__project" aria-label={`Project: ${project.name}`}>
        <span className="pnav__avatar" data-color={avatarIndex(project.id)} aria-hidden>{initials(project.name)}</span>
        {project.name}
        <Icon name="chevron-down" size={docked ? 11 : 14} />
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
  );
  const head = docked && stage
    ? <h1 key="head">What should change in <em>{nameOf(stage)}</em>?</h1>
    : <h1 key="head">What should we make in {chooseProject}</h1>;
  const missing = found === false && (
    <div className="tnote is-error" role="alert" key="missing">
      <p>{isTauri ? `sparkBook could not find the ${agent} command. Install it, or pick another agent.` : "Agents need the desktop app."}</p>
      {isTauri && <button type="button" className="director__link" onClick={look}>Look again</button>}
    </div>
  );
  const ideas = (
    <ul className="ideas" aria-label="Ideas" key="ideas">
      {asksFor(docked ? stage : null, marked).map((ask) => <li key={ask}><button type="button" onClick={() => { setDraft(joined(useThreads.getState().draft, ask)); focusBox(); }}>{ask}</button></li>)}
    </ul>
  );
  const composer = (
    <div className="director__write" key="write">
      <Composer
        draft={draft}
        onDraft={setDraft}
        placeholder={docked ? `Tell ${name} what to do` : `Describe a film, a picture, a 3D model, a document. ${name} makes it.`}
        disabled={found === false}
        busy={busy}
        onSend={(text) => void send(text, (said) => newThread({ project: project.id, root: project.rootPath, agent, model, access }, said))}
      >
        <Choice
          name="Agent"
          label={name}
          entries={[
            ...Object.values(ADAPTERS).map((a) => ({ id: a.id, label: a.name, checked: a.id === agent })),
            { separator: true, id: "s" },
            ...AGENTS.filter((a) => !(a.id in ADAPTERS)).map((a) => ({ id: a.id, label: a.name, icon: "terminal", hint: "Opens in a terminal" })),
          ]}
          onSelect={(id) => {
            const other = AGENTS.find((a) => a.id === id && !(id in ADAPTERS));
            if (other) void showShell(project.rootPath, other.name, other.command);
            else if (id !== agent) setLast({ agent: id as AgentId, model: null });
          }}
        />
        <ModelChoice agent={agent} model={model} onChange={(m) => setLast({ model: m })} />
        <AccessChoice agent={agent} access={access} onChange={(a) => setLast({ access: a })} />
      </Composer>
      {!docked && <p className="director__where">{project.rootPath}{branch && <span><Icon name="git-branch" size={12} />{branch}</span>}</p>}
    </div>
  );
  // By key, so that what is typed stays while the panel changes places.
  return (
    <div className="director__new">
      {docked ? [head, ideas, missing, composer] : [head, missing, composer, ideas, <Recent key="recent" root={project.rootPath} />]}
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
  const top = useRef(0);
  const onScroll = () => {
    const el = pane.current!;
    // Only the user goes up. What grows below, such as a picture that was
    // read, leaves the end without anyone having left it.
    const up = el.scrollTop < top.current;
    top.current = el.scrollTop;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) stick.current = true;
    else if (up) stick.current = false;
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
  const { change } = useThreads.getState();
  const name = ADAPTERS[agent].name;
  const working = isWorking(thread);
  const last = lastTurn(thread);
  const ask = thread.asks[0];
  const { pane, atEnd, go, onScroll } = useEnd(thread);
  const { busy, send } = useSend(root, (text) => change(id, { draft: joined(text, useThreads.getState().get(id)?.draft ?? "") }));

  useEffect(() => {
    void openThread(id);
    const look = () => useThreads.getState().change(id, { seen: true });
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [id]);

  const sendRef = useRef(send);
  sendRef.current = send;
  const answered = useRef(new Set<string>());
  const onSignIn = useCallback(() => void signIn(root, agent), [root, agent]);
  const onRetry = useCallback(() => {
    const again = lastTurn(useTalks.getState().talks[id]?.thread ?? NO_TALK.thread)?.asked;
    if (!again || busy) return;
    void sendRef.current(again, (said) => sendMessage(id, said), prepareAgain);
    focusBox();
  }, [id, busy]);
  // Not taken yet: the first one is on its way, the others wait for the turn.
  const going = working ? [] : queue.slice(0, 1);
  const next = queue.slice(going.length);

  return (
    <div className="director__thread">
      <div className="director__scroll" ref={pane} onScroll={onScroll}>
        <div className="director__col">
          {thread.turns.map((t) => (
            <TurnView key={t.id} thread={id} turn={t} root={root} waiting={t === last && Boolean(ask)} onSignIn={onSignIn} onRetry={t === last && !queue.length ? onRetry : null} />
          ))}
          {going.map((text) => (
            <article className="turn" key="going">
              <Asked text={text} />
              <Doing since={info.updated} label={running && thread.ready ? "Sending" : `Starting ${name}`} />
            </article>
          ))}
          {error && (
            <div className="tnote is-error" role="alert">
              <p>{!running && info.draft && <strong>{name} did not start. Your message is back in the box.</strong>}{error}</p>
            </div>
          )}
        </div>
      </div>
      <div className="director__foot">
        {!atEnd && <button type="button" className="director__latest" onClick={go}><Icon name="chevron-down" size={12} />Latest</button>}
        {ask && (
          <AskCard
            key={ask.id} ask={ask} name={name} root={root} more={thread.asks.length - 1}
            onReply={(r) => {
              // A second click must not answer the next question.
              if (answered.current.has(ask.id)) return;
              answered.current.add(ask.id);
              reply(id, ask, r);
              focusBox();
            }}
          />
        )}
        {next.length > 0 && (
          <ol className="nexts" aria-label="Sent after this turn">
            {next.map((text, i) => (
              <li key={i}>
                <span>{splitMarks(text).text}</span>
                <button type="button" className="director__link" onClick={() => change(id, { draft: [takeBack(id, going.length + i), info.draft].filter(Boolean).join("\n\n") })}>Take back</button>
              </li>
            ))}
          </ol>
        )}
        <Composer
          key={id}
          draft={info.draft}
          onDraft={(draft) => change(id, { draft })}
          busy={busy}
          onSend={(text) => { go(); void send(text, (said) => sendMessage(id, said)); }}
          onStop={() => stopThread(id)}
          working={working || queue.length > 0}
          placeholder={working ? "Say what comes after this" : `Reply to ${name}`}
        >
          <ModelChoice named agent={agent} model={model} onChange={(m) => adjustThread(id, { model: m })} />
          <AccessChoice agent={agent} access={access} onChange={(a: Access) => adjustThread(id, { access: a })} />
        </Composer>
      </div>
    </div>
  );
}

const STANDS: Record<ThreadInfo["stand"], string> = { waiting: "Needs you", working: "Working", done: "Done", stopped: "Stopped", failed: "Failed" };

/** Which thread this is, the way to the others, and what can be done with it. */
const Head = memo(function Head() {
  const id = useThreads((s) => s.activeId);
  const threads = useThreads((s) => s.threads);
  const info = threads.find((t) => t.id === id);
  const others = inOrder(threads.filter((t) => !t.settled && t.id !== id));
  const entries: DropdownEntry[] = [
    ...(info ? [{ id: "+", label: "New thread", icon: "plus", shortcut: isMac ? "⌘N" : "Ctrl N" }] : []),
    ...(info && others.length ? [{ separator: true as const, id: "-" }] : []),
    ...others.slice(0, 12).map((t) => ({ id: t.id, label: t.title, hint: STANDS[t.stand] })),
  ];
  return (
    <header className="director__head">
      {entries.length > 0 ? (
        <DropdownRoot>
          <DropdownTrigger className="director__title" title="Go to another thread"><span>{info?.title ?? "New thread"}</span><Icon name="chevron-down" size={11} /></DropdownTrigger>
          <DropdownContent entries={entries} onSelect={(to) => (to === "+" ? startThread() : showThread(to))} />
        </DropdownRoot>
      ) : <h2 className="director__title">{info?.title ?? "New thread"}</h2>}
      {info && (
        <>
          <button type="button" className="icon-btn" aria-label="New thread" title={`New thread (${isMac ? "⌘N" : "Ctrl+N"})`} onClick={startThread}><Icon name="plus" size={15} /></button>
          <DropdownRoot>
            <DropdownTrigger className="icon-btn" aria-label="Thread actions"><Icon name="more" size={16} /></DropdownTrigger>
            <DropdownContent
              align="end"
              entries={[
                { id: "terminal", label: "Go on in a terminal", icon: "terminal" },
                { separator: true, id: "t" },
                { id: "rename", label: "Rename…", icon: "pencil" },
                { id: "settle", label: info.settled ? "Bring back" : "Settle", icon: "archive" },
                { separator: true, id: "s" },
                { id: "delete", label: "Delete…", icon: "trash", destructive: true },
              ]}
              onSelect={(a) => {
                if (a === "terminal") void threadInTerminal(info.id);
                else if (a === "rename") askToRename(info.id);
                else if (a === "delete") askToDelete(info.id);
                else { useThreads.getState().change(info.id, { settled: !info.settled }); if (!info.settled) useThreads.getState().show(null); }
              }}
            />
          </DropdownRoot>
        </>
      )}
    </header>
  );
});

export const Director = memo(function Director({ docked, hidden }: { docked: boolean; hidden: boolean }) {
  const info = useThreads((s) => s.threads.find((t) => t.id === s.activeId));
  return (
    <section className="director" aria-label="Agent" hidden={hidden} data-docked={docked || undefined}>
      {(docked || info) && <Head />}
      {info ? <ThreadBoundary key={info.id} id={info.id}><ThreadView info={info} /></ThreadBoundary> : <NewThread docked={docked} />}
    </section>
  );
});
