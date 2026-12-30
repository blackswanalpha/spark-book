/* ============================================================
   sparkBook · src/App.tsx
   The window: sidebar with the open projects, top bar, tabs, the
   editor for the active file, terminal drawer and status bar.
   Which project is in front is shell/projectSession's business.
   ============================================================ */
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TopBar } from "@shell/TopBar";
import { ViewSwitch } from "@shell/ViewSwitch";
import { SideBar } from "@shell/SideBar";
import { TerminalDrawer } from "@shell/TerminalPanel";
import { SettingsDialog } from "@shell/Settings/SettingsDialog";
import { Tabs } from "@ui/Tabs";
import { Icon } from "@ui/Icon";
import { StatusBar } from "@ui/StatusBar";
import { Omnibox } from "@shell/omnibox/Omnibox";
import { ConflictBanner } from "@shell/ConflictBanner";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { HtmlPreview } from "@editor/HtmlPreview";
import { SvgEditor } from "@editor/SvgEditor";
import { SplashScreen } from "@shell/SplashScreen";
import { Home } from "@shell/home/Home";
import { openPath } from "@shell/openDocument";
import { activateProject, bootProjects, closeProject, flushProjects, removeProject } from "@shell/projectSession";
import { saveAs } from "@shell/save";
import { SurfaceBoundary } from "@shell/SurfaceBoundary";
import { onDesk, shortcutFor, YIELDS, isMac } from "@shell/shortcuts";
import { useUnsavedGuard } from "@shell/useUnsavedGuard";
import { ThemeProvider } from "@theme/ThemeProvider";
import { ToastProvider, useToast } from "@ui/Toast";
import { basename, docsOnlyIn, flushSurfaces, useDocs, type DocMode, type OpenDoc } from "@store/documents";
import { useTerminal } from "@store/terminal";
import { tabsOfLive } from "@shell/Terminal/sessions";
import { ptyList } from "@bridge/pty";
import { dirName, isUnder, useExplorer } from "@store/explorer";
import { loadRecents, useRecents } from "@store/recents";
import { hydrateSettings } from "@store/settings";
import { useProjects, projectId, LOOSE_ID } from "@store/projects";
import { dropDrafts } from "@shell/drafts";
import { registerLayoutBridge, isRestoring } from "@shell/workspace";
import { isTauri, openUrl } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { onFileChanged } from "@bridge/events";
import { written } from "@bridge/inFlight";
import { checkForUpdates, checkForUpdatesOnBoot, getRuntimeVersion, restartToUpdate } from "@bridge/updater";
import { APP_VERSION } from "@version";
import { restoreZoom, zoomIn, zoomOut, zoomReset } from "@shell/zoom";
import { useSidebarLayout, SIDEBAR_MAX } from "@shell/useSidebarLayout";
import { buildCommands, type CommandSpec } from "@commands/registry";
import OpenDialog from "@ui/OpenDialog";
import ProjectSwitcher from "@shell/ProjectSwitcher";
import { ProjectDialogs } from "@shell/ProjectDialogs";
import ProjectPicker from "@shell/project/ProjectPicker";
import { Desk, ThreadActions } from "@shell/desk/Desk";
import { ThreadDialogs, mayEndAgents } from "@shell/desk/ThreadDialogs";
import { mode, useDesktop } from "@shell/desk/mode";
import { flushThreads, useThreads } from "@store/threads";
import { bootThreads, setLooking } from "./agents/runtime";
import "./App.css";

/* The heavier surfaces are code-split: pdf.js alone is larger than the
   rest of the renderer, and a markdown session should never pay for it.
   `lazy` needs module scope, see the note by TerminalStandaloneInner. */
const ImageViewer = lazy(() => import("@editor/ImageViewer").then((m) => ({ default: m.ImageViewer })));
const ImageEditor = lazy(() => import("@editor/ImageEditor").then((m) => ({ default: m.ImageEditor })));
const AnimationBuilder = lazy(() => import("@editor/AnimationBuilder").then((m) => ({ default: m.AnimationBuilder })));
const PdfReader = lazy(() => import("@editor/PdfReader").then((m) => ({ default: m.PdfReader })));
const MediaPlayer = lazy(() => import("@editor/MediaPlayer").then((m) => ({ default: m.MediaPlayer })));
const SocialComposer = lazy(() => import("@editor/SocialComposer").then((m) => ({ default: m.SocialComposer })));
const Storyboard = lazy(() => import("@editor/Storyboard").then((m) => ({ default: m.Storyboard })));
const readRich = () => import("@editor/RichEditor").then((m) => ({ default: m.RichEditor }));
const RichEditor = lazy(readRich);

/** What brings a file to the front when it is clicked: a tab, a view, a file
    or project in the sidebar. */
const OPENERS = "[data-opens-file]";

const SURFACES: Record<DocMode, ComponentType<{ docId: string }>> = {
  markdown: MarkdownEditor,
  rich: RichEditor,
  code: CodeEditor,
  html: HtmlPreview,
  svg: SvgEditor,
  image: ImageViewer,
  imageedit: ImageEditor,
  animation: AnimationBuilder,
  pdf: PdfReader,
  video: MediaPlayer,
  audio: MediaPlayer,
  social: SocialComposer,
  storyboard: Storyboard,
};

/** Reads the rich text editor before it is asked for. After that a file goes
    from Markdown to rich text at once: `lazy` says "Opening…" for a moment
    even when it has the code, and a key typed then is lost. */
const readAhead = () => readRich().then((m) => { SURFACES.rich = m.default; }, () => {});

/** What the window shows of a file: not its text, nor where the cursor is. */
type ShownDoc = Pick<OpenDoc, "id" | "name" | "path" | "mode" | "dirty" | "conflict">;

/** The editor of the file in front. */
const DocSurface = memo(function DocSurface({ doc }: { doc: ShownDoc }) {
  // The same one for as long as the file is shown, whatever is read meanwhile.
  const [Surface] = useState(() => SURFACES[doc.mode]);
  return (
    <SurfaceBoundary doc={doc}>
      <Suspense fallback={<div className="app__surface-loading">Opening {doc.name}…</div>}>
        <Surface docId={doc.id} />
      </Suspense>
    </SurfaceBoundary>
  );
});

/** The bar follows the text and the cursor, and the window does not. */
function FrontStatus() {
  const doc = useDocs((s) => (s.active ? s.docs[s.active] : null));
  return doc && <StatusBar doc={doc} />;
}

const requestCloseTab = (id: string) =>
  window.dispatchEvent(new CustomEvent("spark:tab:close:request", { detail: { id } }));
const requestOpenFolder = () =>
  window.dispatchEvent(new CustomEvent("spark:command", { detail: { id: "file.openFolder" } }));

/* Module scope rather than a ref: StrictMode remounts the component,
   which would reset a ref and restore every tab twice. */
let booted: Promise<void> | null = null;

/* Help menu links point at the public repository. */
const REPO_URL = "https://github.com/blackswanalpha/spark-book";

type Handler = (detail: any) => void;

/** Listen to a set of window events for as long as the component lives.
    The latest handlers are used without subscribing again. */
function useWindowEvents(handlers: Record<string, Handler>) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const names = Object.keys(latest.current);
    const on = (e: Event) => latest.current[e.type]?.((e as CustomEvent).detail);
    names.forEach((n) => window.addEventListener(n, on));
    return () => names.forEach((n) => window.removeEventListener(n, on));
  }, []);
}

/** Files in the front project that have a copy on disk. */
const frontFiles = () => {
  const { order, docs } = useDocs.getState();
  return order.filter((id) => docs[id]?.path);
};

function Shell() {
  const toast = useToast();
  // One string, so that a key draws the editor and not the window.
  const tabs = useDocs((s) => JSON.stringify(s.order.map((id) => {
    const { name, path, mode, dirty, conflict } = s.docs[id];
    return { id, name, path, mode, dirty, conflict } satisfies ShownDoc;
  })));
  const docs = useMemo(() => JSON.parse(tabs) as ShownDoc[], [tabs]);
  const active = useDocs((s) => s.active);
  const sidebar = useSidebarLayout();
  const [showStatus, setShowStatus] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const desktop = useDesktop();
  // Strings, so that a thread at work does not draw the window.
  const threadTitle = useThreads((s) => (desktop ? s.threads.find((t) => t.id === s.activeId)?.title ?? null : null));
  const threadProject = useThreads((s) => (desktop ? s.threads.find((t) => t.id === s.activeId)?.project ?? null : null));
  const [bootReady, setBootReady] = useState(false);
  const { mayDrop, modal: unsavedModal } = useUnsavedGuard();
  const commands = useMemo<CommandSpec[]>(() => buildCommands(), []);

  const projectList = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeId);
  const activeProject = projectList.find((p) => p.id === activeProjectId) ?? null;
  const activeDoc = docs.find((d) => d.id === active) ?? null;

  const runCommand = useCallback((id: string) => {
    commands.find((c) => c.id === id)?.run();
  }, [commands]);

  useEffect(() => hydrateSettings(), []);

  /* Layout bridge: sidebar geometry lives in a hook and the status bar
     toggle in local state, out of reach of the workspace module that
     saves them. */
  const layout = useRef({ sidebar, showStatus });
  layout.current = { sidebar, showStatus };
  useEffect(() => {
    registerLayoutBridge({
      getWidth: () => layout.current.sidebar.width,
      getCollapsed: () => layout.current.sidebar.collapsed,
      getShowStatus: () => layout.current.showStatus,
      setWidth: (px) => layout.current.sidebar.setWidth(px),
      setCollapsed: (v) => layout.current.sidebar.setCollapsed(v),
      setShowStatus: (v) => setShowStatus(v),
    });
    return () => registerLayoutBridge(null);
  }, []);

  /* ---------- Boot ---------- */
  useEffect(() => {
    if (booted) { void booted.then(() => setBootReady(true)); return; }
    booted = Promise.all([bootProjects(), loadRecents()]).then(() => {}, (e) => {
      // Whatever could not be read, the editor itself must open.
      toast.error("Your last session could not be restored", hostErrorMessage(e));
    });
    void booted.then(() => setBootReady(true));
    setLooking(() => mode() === "desktop");
    bootThreads().catch((e) => toast.error("Your threads could not be read", hostErrorMessage(e)));
  }, [toast]);

  /* Not before the opening screen has gone: it would stand still meanwhile. */
  useEffect(() => {
    if (!bootReady) return;
    const timer = setInterval(() => {
      if (document.getElementById("splash")) return;
      clearInterval(timer);
      void readAhead();
    }, 500);
    return () => clearInterval(timer);
  }, [bootReady]);

  /* ---------- Closing things that may hold unsaved work ---------- */

  const leaving = useRef(false);
  /** Everything saved or let go, and the session written down. */
  const mayQuit = async (context?: string) => {
    // First what is typed but not handed over. It can land in a tab that
    // was saved until now, so the question comes after.
    flushSurfaces();
    await written();
    if (!(await mayEndAgents())) return false;
    if (!(await mayDrop(() => Object.values(useDocs.getState().docs), context))) return false;
    // What is still unsaved was let go.
    await dropDrafts();
    await flushProjects();
    await flushThreads();
    return true;
  };
  const quit = async () => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      if ((await mayQuit("They are lost if you quit without saving.")) && isTauri) await getCurrentWindow().destroy();
    } catch (e) {
      toast.error("Could not close the window", hostErrorMessage(e));
    } finally {
      leaving.current = false;
    }
  };

  /* Alt+F4, the taskbar and the session ending go through the window
     manager, not through our own button. */
  const quitRef = useRef(quit);
  quitRef.current = quit;
  useEffect(() => {
    if (!isTauri) return;
    const off = getCurrentWindow().onCloseRequested((e) => {
      e.preventDefault();
      void quitRef.current();
    });
    return () => void off.then((un) => un());
  }, []);

  useWindowEvents({
    "spark:command": (d) => d?.id && runCommand(d.id),
    "spark:toast:success": (d) => d?.title && toast.success(d.title, d.body),
    "spark:toast:error": (d) => d?.title && toast.error(d.title, d.body),
    "spark:toast:info": (d) => d?.title && toast.info(d.title, d.body),
    "spark:settings:open": () => setSettingsOpen(true),
    "spark:toggleSidebar": () => sidebar.toggle(),
    "spark:toggleStatusBar": () => setShowStatus((v) => !v),
    "spark:view:zoom:in": zoomIn,
    "spark:view:zoom:out": zoomOut,
    "spark:view:zoom:reset": zoomReset,

    "spark:saveas:open": (d) => {
      const id = d?.docId ?? useDocs.getState().active;
      if (id) void saveAs(id, d?.suggestedName);
    },
    "spark:tab:close:request": async ({ id }: { id: string }) => {
      const doc = () => [useDocs.getState().docs[id]].filter(Boolean);
      if (doc().length && (await mayDrop(doc))) useDocs.getState().close(id);
    },
    "spark:folder:open": async (d: { path?: string | null; projectId?: string }) => {
      const path = d?.path ?? null;
      if (!path && !d?.projectId) return;
      const here = projectId(path) === useProjects.getState().activeId;
      if (await activateProject(path) && here && path) void useExplorer.getState().setRoot(path);
    },
    "spark:project:close": async (d?: { id?: string; forget?: boolean }) => {
      const id = d?.id ?? useProjects.getState().activeId;
      if (!id) return;
      const name = useProjects.getState().get(id)?.name ?? "The project";
      if (!(await mayDrop(() => docsOnlyIn(useDocs.getState(), id), `Closing ${name} closes its tabs.`))) return;
      await (d?.forget ? removeProject(id) : closeProject(id));
    },
    // Through the window's own close event, where the host also notes its size.
    "spark:window:close:request": () => { if (isTauri) void getCurrentWindow().close(); else void quit(); },
    "spark:update:restart": async () => {
      if (!(await mayQuit("sparkBook restarts to finish the update."))) return;
      await restartToUpdate().catch((e) => toast.error("Could not restart", hostErrorMessage(e)));
    },
    "spark:window:minimize": () => { if (isTauri) getCurrentWindow().minimize().catch(windowRefused); },
    "spark:window:maximize": () => { if (isTauri) getCurrentWindow().toggleMaximize().catch(windowRefused); },

    "spark:help:checkForUpdates": () => void checkForUpdates({
      silent: false, onInfo: toast.info, onSuccess: toast.success, onError: toast.error,
    }),
    "spark:help:about": () => void getRuntimeVersion().then((v) => toast.info(`sparkBook v${v ?? APP_VERSION}`)),
    "spark:help:docs": () => visit(REPO_URL),
    "spark:help:releaseNotes": () => visit(`${REPO_URL}/releases`),
    "spark:help:reportIssue": () => visit(`${REPO_URL}/issues/new`),
  });
  const windowRefused = (e: unknown) => toast.error("The window did not answer", hostErrorMessage(e));
  const visit = (url: string) => {
    if (!isTauri) window.open(url, "_blank", "noopener");
    else openUrl(url).catch((e) => toast.error("Could not open the link", hostErrorMessage(e)));
  };

  useEffect(() => { restoreZoom(); }, []);
  useEffect(() => (isTauri ? checkForUpdatesOnBoot(toast) : undefined), [toast]);

  /* ---------- Keys ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent, capturing: boolean) => {
      const key = shortcutFor(e);
      if (!key || e.defaultPrevented) return;
      const id = mode() === "desktop" ? onDesk(key) : key;
      if (!id) return e.preventDefault();
      // A shell sees every key first; what it leaves comes back up here.
      const inShell = (e.target as Element | null)?.closest?.(".tv");
      if (capturing === (Boolean(inShell) || YIELDS.has(id))) return;
      e.preventDefault();
      if (capturing) e.stopPropagation();
      // A dialog waits for its own answer. Closing another tab behind it
      // would ask a second question in place of the first.
      if (!id.startsWith("view.zoom") && document.querySelector(".dialog[data-state='open']")) return;
      if (!id.startsWith("project:")) return runCommand(id);
      const { openIds, get } = useProjects.getState();
      const project = get(openIds[Number(id.slice(8)) - 1] ?? "");
      if (project) void activateProject(project.rootPath);
    };
    const down = (e: KeyboardEvent) => onKey(e, true);
    const up = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keydown", up);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keydown", up);
    };
  }, [runCommand]);

  /* ---------- Files changed by other programs ---------- */
  useEffect(() => {
    let off: (() => void)[] = [];
    let gone = false;
    const keep = (un: () => void) => { if (gone) un(); else off.push(un); };
    void useExplorer.getState().subscribeToFileChanges().then(keep);
    void onFileChanged((ev) => {
      if (ev.kind === "removed") return;
      const { docs } = useDocs.getState();
      void useDocs.getState().checkDisk(frontFiles().filter((id) => {
        const path = docs[id].path as string;
        return ev.kind === "bulk" ? isUnder(path, ev.path) : path === ev.path;
      }));
    }).then(keep);
    // Only the front project's folder is watched, and a watcher can miss
    // things while the window is away.
    const check = () => void useDocs.getState().checkDisk(frontFiles());
    window.addEventListener("focus", check);
    keep(() => window.removeEventListener("focus", check));
    return () => { gone = true; off.forEach((un) => un()); off = []; };
  }, []);
  useEffect(() => { void useDocs.getState().checkDisk(frontFiles()); }, [activeProjectId]);

  /* Files opened without a folder still get a tree: their own. */
  const explorerRoot = useExplorer((s) => s.root);
  const looseFile = !activeProject?.rootPath && !explorerRoot ? activeDoc?.path : null;
  useEffect(() => {
    if (looseFile && !isRestoring(LOOSE_ID)) void useExplorer.getState().setRoot(dirName(looseFile));
  }, [looseFile]);

  /* A file that comes to the front, or is shown another way, takes the
     keyboard, unless something else has it: the shell being typed in, a
     dialog, the file tree. A click on what brings a file to the front
     leaves the keyboard there, where the next key would switch or close a
     tab, so that does not count. Going along the tabs by key does. */
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const shown = activeDoc && `${activeDoc.id} ${activeDoc.mode}`;
  const shellOpen = useTerminal((s) => s.isOpen);
  // Counted, because the file in front can be clicked again: nothing changes
  // then but the keyboard.
  const [clicks, setClicks] = useState(0);
  const byMouse = useRef(false);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!e.detail || !(e.target instanceof Element) || !e.target.closest(OPENERS)) return;
      byMouse.current = true;
      setClicks((n) => n + 1);
    };
    const onKey = () => { byMouse.current = false; };
    document.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  const front = useRef({ shown, shellOpen, clicks });
  useEffect(() => {
    const was = front.current;
    front.current = { shown, shellOpen, clicks };
    // Hiding the shell gives the keyboard back too. Showing it does not.
    if (!shown || (shown === was.shown && clicks === was.clicks && !(was.shellOpen && !shellOpen))) return;
    // Surfaces are split into chunks, so the first of a kind mounts late.
    let tries = 30;
    let timer: ReturnType<typeof setTimeout>;
    const take = () => {
      const has = document.activeElement;
      const clicked = byMouse.current && has?.closest(OPENERS);
      if (has && has !== document.body && !clicked && (shellOpen || !has.closest(".term"))) return;
      const surface = surfaceRef.current;
      const field = surface?.querySelector<HTMLElement>("[data-takes-keys]")
        ?? surface?.querySelector<HTMLElement>(".cm-content, .ProseMirror, textarea");
      if (field) field.focus({ preventScroll: true });
      else if (--tries > 0) timer = setTimeout(take, 50);
    };
    timer = setTimeout(take);
    return () => clearTimeout(timer);
  }, [shown, shellOpen, clicks]);

  /* ---------- View ---------- */

  const tabList = useMemo(() => {
    const names = docs.map((d) => d.name);
    return docs.map((d, i) => {
      const twin = names.indexOf(d.name) !== i || names.lastIndexOf(d.name) !== i;
      return {
        id: d.id,
        label: d.name,
        title: d.path ?? "Not saved yet",
        hint: twin && d.path ? basename(dirName(d.path)) : undefined,
        dirty: d.dirty,
        closable: true,
      };
    });
  }, [docs]);

  const root = activeProject?.rootPath ?? null;
  const folder = activeDoc?.path && root && isUnder(activeDoc.path, root)
    ? dirName(activeDoc.path).slice(root.replace(/\/$/, "").length + 1)
    : null;
  /* Everything below that does not show what changed is memoized, so what it
     is given has to stay the same: a click on an icon changes one thing, and
     used to draw the whole window again. */
  const openFile = useCallback(
    (path: string) => void openPath(path).catch((e) => toast.error("Could not open the file", hostErrorMessage(e))),
    [toast],
  );
  const say = useCallback((msg: string) => toast.info(msg), [toast]);
  const { setCollapsed } = sidebar;
  const hideSidebar = useCallback(() => setCollapsed(true), [setCollapsed]);
  const showSidebar = useCallback(() => setCollapsed(false), [setCollapsed]);
  const home = useMemo(() => (
    <button
      type="button"
      className="tabs__home"
      aria-label="Project home"
      aria-pressed={active === null}
      title="Project home (Alt+Home)"
      onClick={useDocs.getState().showHome}
    >
      <Icon name="home" size={15} />
    </button>
  ), [active]);

  return (
    <div className={`app ${isMac && isTauri ? "app--mac" : ""}`} data-mode={desktop ? "desktop" : "terminal"}>
      <aside
        ref={sidebar.paneRef as React.Ref<HTMLElement>}
        className="app__sidebar"
        style={{ width: sidebar.width }}
        hidden={sidebar.collapsed}
        aria-label="Sidebar"
      >
        <SideBar
          desktop={desktop}
          onOpen={openFile}
          activePath={activeDoc?.path ?? undefined}
          onRequestOpenFolder={requestOpenFolder}
          onInfo={say}
          onError={toast.error}
          onCollapse={hideSidebar}
        />
      </aside>
      <div
        className={`app__sidebar-resizer ${sidebar.dragging ? "is-dragging" : ""}`}
        hidden={sidebar.collapsed}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuenow={sidebar.width}
        aria-valuemin={0}
        aria-valuemax={SIDEBAR_MAX}
        tabIndex={0}
        onPointerDown={sidebar.startResize}
        onKeyDown={sidebar.onHandleKeyDown}
        onDoubleClick={sidebar.reset}
      />

      <main className="app__main">
        <TopBar
          desktop={desktop}
          project={desktop ? projectList.find((p) => p.id === threadProject)?.name ?? null : activeProject?.name ?? null}
          folder={desktop ? null : folder}
          file={desktop ? threadTitle ?? "New thread" : activeDoc?.name ?? null}
          dirty={!desktop && (activeDoc?.dirty ?? false)}
          sidebarHidden={sidebar.collapsed}
          onShowSidebar={showSidebar}
          commands={commands}
          >
            {desktop ? <ThreadActions /> : activeDoc && <ViewSwitch doc={activeDoc} />}
          </TopBar>
        {/* The terminal can fill this area, so it needs a box of its own. */}
        <div className="app__work" {...(desktop ? { inert: "" } : {})}>
          {docs.length > 0 && (
            <Tabs
              tabs={tabList}
              activeId={active ?? ""}
              onSelect={useDocs.getState().setActive}
              onClose={requestCloseTab}
              onMove={useDocs.getState().moveTab}
              before={home}
            />
          )}
          <div className="app__editor">
            {activeDoc ? (
              <>
                {activeDoc.conflict && <ConflictBanner doc={activeDoc} />}
                <div key={activeDoc.id + activeDoc.mode} className="app__surface" ref={surfaceRef}>
                  <DocSurface doc={activeDoc} />
                </div>
              </>
            ) : (
              bootReady && <Home project={activeProject} />
            )}
          </div>
          {/* Never inside a condition: unmounting it ends every shell. */}
          <TerminalDrawer />
        </div>
        {showStatus && <FrontStatus />}
        {desktop && bootReady && <Desk />}
      </main>

      <SplashScreen ready={bootReady} />
      <Omnibox commands={commands} />
      <ThreadDialogs />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <OpenDialog />
      <ProjectSwitcher />
      <ProjectDialogs />
      <ProjectPicker />
      {unsavedModal}
    </div>
  );
}

function isTerminalWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("terminal");
  } catch {
    return false;
  }
}

/* Declared at module scope. Calling React.lazy() inside a component body
   builds a NEW lazy type on every render, which React treats as a
   different component: the terminal would unmount, remount and kill its
   shell on each parent update. */
const TerminalStandaloneInner = lazy(() =>
  import("@shell/TerminalPanel").then((m) => ({ default: m.TerminalStandaloneInner })),
);
type PoppedTab = import("@shell/TerminalPanel").PoppedTab;

/** The panel's tabs as the pop-out URL carries them; garbage is no tabs. */
function parsePoppedTabs(raw: string | null): PoppedTab[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const tabs = parsed.filter(
      (t): t is PoppedTab => typeof t?.cwd === "string" && typeof t?.label === "string",
    );
    return tabs.length
      ? tabs.map((t) => ({
          cwd: t.cwd,
          label: t.label,
          name: typeof t.name === "string" ? t.name : null,
          remote: t.remote === true,
          privilege: t.privilege === "root" ? "root" : "user",
          adopt: typeof t.adopt === "string" ? t.adopt : undefined,
        }))
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Terminal-only window (`index.html?terminal=1`), opened as a separate
 * OS window. The session runs in the Rust host, so the cwd it was opened
 * with is all this view needs: each tab keeps the directory it spawned
 * in, and "+" starts beside the active one.
 */
function TerminalStandalone() {
  const params = new URLSearchParams(window.location.search);
  const cwd = params.get("cwd") || "/";
  const initialPrivilege = params.get("privilege") === "root" ? "root" : "user";
  const initialMobile = params.get("mobile") === "1";
  /* A page loaded again finds the shells this window had by then, which are
     not the ones its address was made with. */
  const [tabs, setTabs] = useState<PoppedTab[] | undefined | null>(null);
  useEffect(() => {
    const opened = parsePoppedTabs(new URLSearchParams(window.location.search).get("tabs"));
    void ptyList().catch(() => []).then((live) => setTabs(live.length ? tabsOfLive(live, opened) : opened));
  }, []);
  const activeIndex = Number(params.get("active") ?? 0) || 0;

  /* This window has its own store instance, so it hydrates settings for
     itself and then follows the main window over the same broadcast. */
  useEffect(() => hydrateSettings(), []);

  if (tabs === null) return null;
  return (
    <Suspense
      fallback={
        <div style={{ padding: 12, color: "var(--text-muted)", background: "var(--term-bg)", height: "100vh" }}>
          Loading terminal…
        </div>
      }
    >
      <TerminalStandaloneInner
        cwd={cwd}
        privilege={initialPrivilege}
        initialMobile={initialMobile}
        tabs={tabs}
        activeIndex={activeIndex}
      />
    </Suspense>
  );
}

export default function App() {
  if (isTerminalWindow()) {
    return (
      <ThemeProvider>
        <TerminalStandalone />
      </ThemeProvider>
    );
  }
  return (
    <ThemeProvider>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </ThemeProvider>
  );
}
