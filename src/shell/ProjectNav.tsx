/* ============================================================
   sparkBook · src/shell/ProjectNav.tsx

   The open projects, in the sidebar. One click brings a project to
   the front with its tabs, tree and terminals as they were. Under
   each project are its shells and open files, so a file in another
   project, or the agent waiting there, is one click away too.
   ============================================================ */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { startReorder } from "@ui/reorder";
import { arrive } from "@motion/index";
import { projectGitBranches, revealInOS } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { basename, groupOf, useDocs } from "@store/documents";
import { LOOSE_ID, useProjects, type Project } from "@store/projects";
import { terminalsOf, useTerminal } from "@store/terminal";
import { displayName } from "./Terminal/sessions";
import { mirrorProject } from "./checkpointManager";
import { newShell } from "./agents";
import { openPath } from "./openDocument";
import { activateProject } from "./projectSession";
import { avatarIndex, initials } from "./projects/model";
import "./ProjectNav.css";

const run = (id: string) => window.dispatchEvent(new CustomEvent("spark:command", { detail: { id } }));
const toast = (kind: "info" | "error", title: string, body?: string) =>
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));

/* ---------- Folded projects ---------- */

const FOLDED_KEY = "spark.projects.folded";
/** Rows under a project before "Show more". */
const MAX_CHILDREN = 5;

function readFolded(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function useFolded() {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set(readFolded()));
  const toggle = (id: string) => setFolded((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
    } catch { /* storage unavailable: folding just does not persist */ }
    return next;
  });
  return { folded, toggle };
}

/* ---------- Branches ---------- */

/** Branch per project id. Read again when the window regains focus: a
    checkout usually happens in a terminal, here or elsewhere. */
function useBranches(projects: Project[]) {
  const key = projects.map((p) => p.rootPath ?? "").filter(Boolean).join("\n");
  const [branches, setBranches] = useState<Record<string, string | null>>({});
  useEffect(() => {
    const roots = key ? key.split("\n") : [];
    if (roots.length === 0) return;
    let cancelled = false;
    const read = () => projectGitBranches(roots).then((found) => {
      if (!cancelled) setBranches(Object.fromEntries(roots.map((r, i) => [r, found[i] ?? null])));
    }, () => {});
    void read();
    window.addEventListener("focus", read);
    return () => { cancelled = true; window.removeEventListener("focus", read); };
  }, [key]);
  return branches;
}

/* ---------- What a project has open ---------- */

interface FileRow { id: string | null; path: string | null; name: string; dirty: boolean }

function useFiles(project: Project): FileRow[] {
  // One string, so a keystroke in some document re-renders nothing here
  // unless it changes what a row shows.
  const live = useDocs((s) => JSON.stringify(groupOf(s, project.id).order.map((id) => {
    const { path, name, dirty } = s.docs[id];
    return { id, path, name, dirty } satisfies FileRow;
  })));
  const front = useDocs((s) => s.project === project.id);
  return useMemo(() => {
    const rows = JSON.parse(live) as FileRow[];
    if (rows.length > 0 || front) return rows;
    // Not entered since launch: what it will come back with.
    return project.workspace.tabs.map(({ path }) => ({ id: null, path, name: basename(path), dirty: false }));
  }, [live, front, project.workspace.tabs]);
}

function useShells(id: string) {
  return useTerminal(useShallow((s) => {
    const g = terminalsOf(s, id);
    return g.spawned ? g.sessions : [];
  }));
}

/* ---------- Rows ---------- */

function ProjectGroup({ project, index, count, branch, front, folded, onFold }: {
  project: Project;
  index: number;
  count: number;
  branch: string | null;
  front: boolean;
  folded: boolean;
  onFold: () => void;
}) {
  const files = useFiles(project);
  const shells = useShells(project.id);
  const bells = useTerminal((s) => s.bells);
  const activeFile = useDocs((s) => (front ? s.active : null));
  const activeShell = useTerminal((s) => (front && s.isOpen ? s.activeId : null));
  const [all, setAll] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const wantsName = useRef(false);
  const mainRef = useRef<HTMLButtonElement | null>(null);

  const total = shells.length + files.length;
  // The file in front and what is not saved are never behind "Show more".
  const shown = all ? files : files.filter((f, i) => (
    i < MAX_CHILDREN - shells.length || f.dirty || (f.id !== null && f.id === activeFile)
  ));
  const open = total > 0 && !folded;
  const unsaved = files.filter((f) => f.dirty).length;
  const ringing = shells.some((s) => bells.has(s.id));
  const { id, name, rootPath } = project;

  const show = () => activateProject(rootPath);
  const showFile = async (f: FileRow) => {
    if (!(await show())) return;
    if (f.id && useDocs.getState().docs[f.id]) useDocs.getState().setActive(f.id);
    else if (f.path) await openPath(f.path).catch((e) => toast("error", `Could not open ${f.name}`, hostErrorMessage(e)));
  };
  const showShell = async (shell: string) => {
    if (!(await show())) return;
    useTerminal.getState().open();
    useTerminal.getState().setActiveSession(shell);
  };

  const commitName = () => {
    if (draft?.trim()) {
      useProjects.getState().renameProject(id, draft);
      const renamed = useProjects.getState().get(id);
      if (renamed) void mirrorProject(renamed);
    }
    setDraft(null);
  };
  /** Done from the keyboard, which goes to the row the field stood in for. */
  const endName = (keep: boolean) => {
    flushSync(() => { if (keep) commitName(); else setDraft(null); });
    mainRef.current?.focus();
  };

  const entries: DropdownEntry[] = [
    { id: "shell", label: "New terminal", icon: "terminal" },
    { separator: true, id: "s1" },
    { id: "rename", label: "Rename", icon: "pencil" },
    ...(rootPath ? [
      { id: "copy", label: "Copy folder path", icon: "copy-path" },
      { id: "reveal", label: "Show in file manager", icon: "external" },
    ] : []),
    { id: "up", label: "Move up", icon: "arrow-up", shortcut: "Alt+Up", disabled: index === 0 },
    { id: "down", label: "Move down", icon: "arrow-down", shortcut: "Alt+Down", disabled: index === count - 1 },
    { separator: true, id: "s2" },
    { id: "close", label: "Close project", icon: "close" },
  ];
  const onMenu = async (choice: string) => {
    const { moveOpen } = useProjects.getState();
    if (choice === "rename") wantsName.current = true;
    else if (choice === "up") moveOpen(id, index - 1);
    else if (choice === "down") moveOpen(id, index + 1);
    else if (choice === "close") window.dispatchEvent(new CustomEvent("spark:project:close", { detail: { id } }));
    else if (choice === "shell") { if (await show()) newShell(); }
    else if (choice === "copy" && rootPath) {
      await navigator.clipboard.writeText(rootPath).then(
        () => toast("info", "Path copied", rootPath),
        (e) => toast("error", "Could not copy the path", hostErrorMessage(e)),
      );
    } else if (choice === "reveal" && rootPath) {
      await revealInOS(rootPath).catch((e) => toast("error", "Could not open the file manager", hostErrorMessage(e)));
    }
  };

  return (
    <>
      <div
        className={`pnav__row ${front ? "is-front" : ""}`}
        onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
      >
        <button
          type="button"
          className="pnav__fold"
          aria-expanded={open}
          aria-label={open ? `Hide what is open in ${name}` : `Show what is open in ${name}`}
          disabled={total === 0}
          onClick={onFold}
        >
          <Icon name="chevron-right" size={11} />
        </button>
        {draft !== null ? (
          <input
            className="pnav__rename"
            autoFocus
            value={draft}
            aria-label="Project name"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "Escape") return;
              // Or the same key presses the row that takes the focus.
              e.preventDefault();
              endName(e.key === "Enter");
            }}
          />
        ) : (
          <button
            ref={mainRef}
            type="button"
            data-opens-file
            className="pnav__main"
            aria-current={front ? "true" : undefined}
            title={[rootPath ?? "Files opened without a folder", index < 9 && `Ctrl+${index + 1}`].filter(Boolean).join("\n")}
            onClick={() => { if (front) useDocs.getState().showHome(); else void show(); }}
            onDoubleClick={() => setDraft(name)}
            onAuxClick={(e) => { if (e.button === 1) void onMenu("close"); }}
            onKeyDown={(e) => {
              const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
              if (by && e.altKey) {
                e.preventDefault();
                useProjects.getState().moveOpen(id, Math.min(count - 1, Math.max(0, index + by)));
              } else if (e.key === "F2") setDraft(name);
            }}
          >
            <span className="pnav__avatar" data-color={avatarIndex(id)} aria-hidden>
              {id === LOOSE_ID ? <Icon name="file" size={11} /> : initials(name)}
            </span>
            <span className="pnav__name">{name}</span>
            {branch && <span className="pnav__branch">{branch}</span>}
          </button>
        )}
        {/* Folded away, what needs attention shows on the project itself. */}
        {!open && ringing && <span className="pnav__bell" role="status" aria-label="A terminal needs attention" title="A terminal needs attention" />}
        {!open && !ringing && unsaved > 0 && <span className="pnav__dot" role="img" aria-label={`${unsaved} unsaved`} title={`${unsaved} unsaved`} />}
        <DropdownRoot open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownTrigger asChild>
            <button type="button" className="pnav__more" aria-label={`${name}: more`}>
              <Icon name="more" size={14} />
            </button>
          </DropdownTrigger>
          <DropdownContent
            entries={entries}
            onSelect={(c) => void onMenu(c)}
            onCloseAutoFocus={(e) => {
              if (!wantsName.current) return;
              wantsName.current = false;
              e.preventDefault();
              setDraft(name);
            }}
          />
        </DropdownRoot>
      </div>

      {open && (
        <ul className="pnav__children" ref={arrive}>
          {shells.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={`pnav__child ${activeShell === s.id ? "is-active" : ""}`}
                title={s.cwd}
                onClick={() => void showShell(s.id)}
              >
                <Icon name="terminal" size={13} />
                <span className="pnav__name">{displayName(s)}</span>
                {bells.has(s.id) && <span className="pnav__bell" role="status" aria-label="Needs attention" />}
              </button>
            </li>
          ))}
          {shown.map((f) => (
            <li key={f.id ?? f.path}>
              <button
                type="button"
                data-opens-file
                className={`pnav__child ${activeFile !== null && activeFile === f.id ? "is-active" : ""}`}
                title={f.path ?? "Not saved yet"}
                onClick={() => void showFile(f)}
              >
                <FileIcon name={f.name} size={13} />
                <span className="pnav__name">{f.name}</span>
                {f.dirty && <span className="pnav__dot" role="img" aria-label="unsaved" />}
              </button>
            </li>
          ))}
          {(shown.length < files.length || (all && files.length + shells.length > MAX_CHILDREN)) && (
            <li>
              <button type="button" className="pnav__child pnav__child--more" onClick={() => setAll((v) => !v)}>
                {all ? "Show less" : `Show ${files.length - shown.length} more`}
              </button>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

const ADD: DropdownEntry[] = [
  { id: "file.openFolder", label: "Open folder…", icon: "open", shortcut: "Ctrl+Shift+O" },
  { id: "project.new", label: "New project…", icon: "folder-plus", shortcut: "Ctrl+Shift+N" },
  { id: "project.clone", label: "Clone repository…", icon: "git-branch" },
  { separator: true, id: "s" },
  { id: "project.switch", label: "All projects…", icon: "projects", shortcut: "Ctrl+Shift+E" },
];

export const ProjectNav = memo(function ProjectNav() {
  const projects = useProjects((s) => s.projects);
  const openIds = useProjects((s) => s.openIds);
  const front = useProjects((s) => s.activeId);
  const { folded, toggle } = useFolded();
  const listRef = useRef<HTMLUListElement | null>(null);

  const open = useMemo(
    () => openIds.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => p !== undefined),
    [openIds, projects],
  );
  const branches = useBranches(open);

  return (
    <nav className="pnav" aria-label="Projects">
      <div className="pnav__head">
        <h2>Projects</h2>
        <DropdownRoot>
          <DropdownTrigger asChild>
            <button type="button" className="icon-btn" aria-label="Add a project" title="Add a project">
              <Icon name="plus" size={15} />
            </button>
          </DropdownTrigger>
          <DropdownContent align="end" entries={ADD} onSelect={run} />
        </DropdownRoot>
      </div>
      {open.length === 0 ? (
        <button type="button" className="pnav__empty" onClick={() => run("file.openFolder")}>
          <Icon name="open" size={14} />
          <span>Open a folder</span>
        </button>
      ) : (
        <ul className="pnav__list" ref={listRef}>
          {open.map((p, i) => (
            <li
              key={p.id}
              data-id={p.id}
              className="pnav__group"
              onPointerDown={(e) => {
                if (!(e.target as HTMLElement).closest(".pnav__main")) return;
                startReorder(e, {
                  axis: "y",
                  id: p.id,
                  items: () => [...(listRef.current?.children ?? [])] as HTMLElement[],
                  onMove: useProjects.getState().moveOpen,
                });
              }}
            >
              <ProjectGroup
                project={p}
                index={i}
                count={open.length}
                branch={p.rootPath ? branches[p.rootPath] ?? null : null}
                front={p.id === front}
                folded={folded.has(p.id)}
                onFold={() => toggle(p.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
});
