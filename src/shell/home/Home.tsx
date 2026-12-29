/* ============================================================
   sparkBook · src/shell/home/Home.tsx

   What shows when no file is open. With a project in front it is that
   project's page: start something, pick up a recent file, run a task,
   and see the posts, storyboards and clips it holds. Without one it
   is where a project is opened.
   ============================================================ */
import { lazy, memo, Suspense, useRef, useState } from "react";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { hostErrorMessage } from "@bridge/checkpoint";
import { formatLength } from "@/content/shots";
import { useMediaSource } from "@editor/MediaPlayer/source";
import type { OpenDoc } from "@store/documents";
import { isUnder, useExplorer } from "@store/explorer";
import { useProjects, type Project } from "@store/projects";
import { useRecents } from "@store/recents";
import { AGENTS, newShell, startAgent } from "@shell/agents";
import { CREATE, create } from "@shell/create";
import { openPath } from "@shell/openDocument";
import { activateProject } from "@shell/projectSession";
import { relativeTime } from "@shell/ProjectSwitcher";
import { runTask } from "@shell/project/tasks";
import { useShortPath } from "@shell/projects/homeDir";
import { avatarIndex, initials } from "@shell/projects/model";
import { folderIn, nameOf, useBoards, useContents, type Contents } from "./contents";
import "./Home.css";

const PostsBoard = lazy(() => import("@editor/PostsBoard").then((m) => ({ default: m.PostsBoard })));

const run = (id: string) => window.dispatchEvent(new CustomEvent("spark:command", { detail: { id } }));

const openFile = (path: string) => void openPath(path).catch((e) => window.dispatchEvent(
  new CustomEvent("spark:toast:error", { detail: { title: `Could not open ${nameOf(path)}`, body: hostErrorMessage(e) } }),
));

const MAX = { recents: 7, tasks: 7, boards: 6, clips: 8, projects: 8 };

export const Home = memo(function Home({ project }: { project: Project | null }) {
  return project?.rootPath
    ? <ProjectHome key={project.id} project={project} root={project.rootPath} />
    : <Start />;
});

/* ---------- Pieces ---------- */

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="home__section">
      <header><h2>{title}</h2>{action}</header>
      {children}
    </section>
  );
}

function CreateRow() {
  return (
    <div className="home__create">
      {CREATE.map((c) => (
        <button key={c.id} type="button" title={c.hint} onClick={() => void create(c.id)}>
          <Icon name={c.icon} size={16} />
          New {c.label}
        </button>
      ))}
    </div>
  );
}

function FileRow({ path, root }: { path: string; root: string | null }) {
  const short = useShortPath();
  return (
    <li>
      <button type="button" className="home__row" title={path} onClick={() => openFile(path)}>
        <FileIcon name={nameOf(path)} size={15} />
        <span className="home__name">{nameOf(path)}</span>
        <span className="home__faint"><bdi>{short(folderIn(path, root))}</bdi></span>
      </button>
    </li>
  );
}

/* ---------- A project ---------- */

const LAST_AGENT = "spark.agent.last";

function AgentButton() {
  const [last, setLast] = useState(() => localStorage.getItem(LAST_AGENT));
  const agent = AGENTS.find((a) => a.id === last) ?? AGENTS[0];
  const start = (id: string) => {
    const a = AGENTS.find((x) => x.id === id);
    if (!a) return;
    try { localStorage.setItem(LAST_AGENT, id); } catch { /* only forgets the choice */ }
    setLast(id);
    startAgent(a);
  };
  return (
    <div className="home__split">
      <button type="button" className="home__button home__button--primary" onClick={() => start(agent.id)}>Start {agent.name}</button>
      <DropdownRoot>
        <DropdownTrigger asChild>
          <button type="button" className="home__button home__button--primary" aria-label="Choose an agent">
            <Icon name="chevron-down" size={12} />
          </button>
        </DropdownTrigger>
        <DropdownContent align="end" entries={AGENTS.map((a) => ({ id: a.id, label: a.name, icon: "terminal" }))} onSelect={start} />
      </DropdownRoot>
    </div>
  );
}

function ProjectHome({ project, root }: { project: Project; root: string }) {
  const { contents, gone, again } = useContents(root);
  const short = useShortPath();
  const recents = useRecents((s) => s.paths).filter((p) => isUnder(p, root)).slice(0, MAX.recents);
  return (
    <div className="home">
      <div className="home__page">
        <header className="home__head">
          <span className="pnav__avatar home__avatar" data-color={avatarIndex(project.id)} aria-hidden>{initials(project.name)}</span>
          <div className="home__id">
            <h1>{project.name}</h1>
            <p title={root}><bdi>{short(root)}</bdi></p>
          </div>
          {!gone && (
            <>
              <button type="button" className="home__button" onClick={newShell}>
                <Icon name="terminal" size={15} />Terminal
              </button>
              <AgentButton />
            </>
          )}
        </header>
        {gone ? (
          <div className="home__start" role="status">
            <p>This folder is not there. It may have been moved, renamed or deleted, or it is on a drive that is not connected.</p>
            <div className="home__buttons">
              <button type="button" className="home__button home__button--primary" onClick={() => { again(); void useExplorer.getState().refresh(); }}>
                <Icon name="refresh" size={15} />Look again
              </button>
              <button type="button" className="home__button" onClick={() => run("project.close")}>Close project</button>
            </div>
          </div>
        ) : <CreateRow />}
        {contents && <Holds contents={contents} root={root} recents={recents} />}
      </div>
    </div>
  );
}

function Holds({ contents, root, recents }: { contents: Contents; root: string; recents: string[] }) {
  const { posts, boards, clips, tasks } = contents;
  const infos = useBoards(boards.slice(0, MAX.boards));
  return (
    <>
      <div className="home__columns">
        <Section title="Recent files">
          {recents.length > 0 ? (
            <ul className="home__list">{recents.map((p) => <FileRow key={p} path={p} root={root} />)}</ul>
          ) : (
            <p className="home__none">Files you open here come back to this list. Ctrl+P finds one by name.</p>
          )}
        </Section>
        {tasks.length > 0 && (
          <Section
            title="Tasks"
            action={tasks.length > MAX.tasks && (
              <button type="button" className="home__link" onClick={() => run("project.runTask")}>All {tasks.length}</button>
            )}
          >
            <ul className="home__list">
              {tasks.slice(0, MAX.tasks).map((t) => (
                <li key={t.id}>
                  <button type="button" className="home__row" title={`Run ${t.command}`} onClick={() => runTask(root, t)}>
                    <Icon name="play" size={14} />
                    <span className="home__name">{t.label}</span>
                    <span className="home__faint home__faint--code">{t.detail ?? t.command}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      {posts.length > 0 && (
        <Section title="Posts">
          <Suspense fallback={null}>
            <PostsBoard root={root} paths={posts} onCreate={(init) => void create("post", "", init)} />
          </Suspense>
        </Section>
      )}

      {infos.length > 0 && (
        <Section title="Storyboards">
          <ul className="home__list">
            {infos.map((b) => (
              <li key={b.path}>
                <button type="button" className="home__row" title={b.path} onClick={() => openFile(b.path)}>
                  <Icon name="mode-storyboard" size={15} />
                  <span className="home__name">{b.title}</span>
                  <span className="home__faint">{b.shots === 0 ? "No shots yet" : `${b.shots} shot${b.shots === 1 ? "" : "s"}, ${formatLength(b.seconds)}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {clips.length > 0 && (
        <Section title="Video">
          <ul className="home__clips">
            {clips.slice(0, MAX.clips).map((p) => <Clip key={p} path={p} root={root} />)}
          </ul>
        </Section>
      )}
    </>
  );
}

/** A frame of the clip. It plays under the pointer. */
function Clip({ path, root }: { path: string; root: string }) {
  const source = useRef({ path, name: nameOf(path), raw: "" } as OpenDoc);
  const { url } = useMediaSource(source.current);
  const [length, setLength] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const still = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    // The first frame is often black.
    if (Number.isFinite(v.duration)) v.currentTime = Math.min(1, v.duration / 4);
  };
  return (
    <li>
      <button
        type="button"
        className="home__clip"
        title={path}
        onClick={() => openFile(path)}
        onPointerEnter={() => void video.current?.play().catch(() => {})}
        onPointerLeave={still}
      >
        <span className="home__frame">
          {url && (
            <video
              ref={video}
              src={url}
              muted
              loop
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration);
                still();
              }}
            />
          )}
          {length !== null && <time>{formatLength(Math.round(length))}</time>}
        </span>
        <span className="home__name">{nameOf(path)}</span>
        <span className="home__faint"><bdi>{folderIn(path, root)}</bdi></span>
      </button>
    </li>
  );
}

/* ---------- No project ---------- */

function Start() {
  const projects = useProjects((s) => s.projects).filter((p) => p.rootPath).slice(0, MAX.projects);
  const recents = useRecents((s) => s.paths).slice(0, MAX.projects);
  return (
    <div className="home">
      <div className="home__page">
        <header className="home__start">
          <h1>Open a folder to start</h1>
          <p>It becomes a project with its own tabs, files and terminals. Open as many as you like, side by side in this window.</p>
          <div className="home__buttons">
            <button type="button" className="home__button home__button--primary" onClick={() => run("file.openFolder")}>
              <Icon name="open" size={15} />Open folder…
            </button>
            <button type="button" className="home__button" onClick={() => run("project.new")}>
              <Icon name="folder-plus" size={15} />New project…
            </button>
            <button type="button" className="home__button" onClick={() => run("project.clone")}>
              <Icon name="git-branch" size={15} />Clone…
            </button>
            <button type="button" className="home__button" onClick={() => run("file.open")}>
              <Icon name="file" size={15} />Open file…
            </button>
          </div>
        </header>
        <CreateRow />
        <div className="home__columns">
          {projects.length > 0 && (
            <Section title="Projects">
              <ul className="home__list">
                {projects.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="home__row" title={p.rootPath ?? undefined} onClick={() => void activateProject(p.rootPath)}>
                      <span className="pnav__avatar" data-color={avatarIndex(p.id)} aria-hidden>{initials(p.name)}</span>
                      <span className="home__name">{p.name}</span>
                      <span className="home__faint">{relativeTime(p.lastOpened)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {recents.length > 0 && (
            <Section title="Recent files">
              <ul className="home__list">{recents.map((p) => <FileRow key={p} path={p} root={null} />)}</ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
