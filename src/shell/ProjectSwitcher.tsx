/* ============================================================
   sparkBook · src/shell/ProjectSwitcher.tsx

   Every project ever opened, with the open ones first. Opened by the
   `spark:projects:open` event: the project name in the top bar,
   Ctrl+Shift+E, or "All projects" in the sidebar.
   ============================================================ */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@ui/Dialog";
import { Input } from "@ui/Input";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { useProjects, type Project } from "@store/projects";
import { mirrorProject } from "@shell/checkpointManager";
import { projectGitBranches, stat } from "@bridge/commands";
import { activateProject } from "./projectSession";
import { useShortPath } from "./projects/homeDir";
import { avatarIndex, filterRows, initials } from "./projects/model";
import "./ProjectSwitcher.css";

/** "2 hours ago". Coarse on purpose: the list is ordered, not audited. */
export function relativeTime(then: number, now = Date.now()): string {
  if (!then) return "never";
  const secs = Math.max(0, Math.round((now - then) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.round(months / 12);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

const run = (id: string) => window.dispatchEvent(new CustomEvent("spark:command", { detail: { id } }));

export default memo(function ProjectSwitcher() {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  /** Keyboard highlight, an index into `visible`. */
  const [cursor, setCursor] = useState(0);
  /** Projects whose folder no longer exists, checked on every open. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  const [branches, setBranches] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  const listRef = useRef<HTMLUListElement | null>(null);

  const projects = useProjects((s) => s.projects);
  const openIds = useProjects((s) => s.openIds);
  const activeId = useProjects((s) => s.activeId);
  const short = useShortPath();

  useEffect(() => {
    const onOpen = () => {
      setFilter("");
      setRenaming(null);
      setCursor(0);
      setOpen(true);
      // A folder deleted or unmounted since it was last opened would
      // otherwise look exactly like one that is fine.
      const list = useProjects.getState().projects.filter((p) => p.rootPath);
      void Promise.all(
        list.map((p) => stat(p.rootPath as string).then((st) => (st.isDir ? null : p.id), () => p.id)),
      ).then((ids) => setMissing(new Set(ids.filter((id): id is string => id !== null))));
      void projectGitBranches(list.map((p) => p.rootPath as string)).then(
        (found) => setBranches(new Map(list.map((p, i) => [p.id, found[i] ?? null]))),
        () => {},
      );
    };
    window.addEventListener("spark:projects:open", onOpen);
    return () => window.removeEventListener("spark:projects:open", onOpen);
  }, []);

  const visible = useMemo(() => {
    // Open ones first, in the sidebar's order; the rest as the store
    // sorts them, pinned then recent.
    const isOpen = (p: Project) => openIds.includes(p.id);
    const sorted = [
      ...openIds.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => p !== undefined),
      ...projects.filter((p) => !isOpen(p)),
    ];
    return filterRows(sorted, filter, branches).map((m) => m.row);
  }, [projects, openIds, filter, branches]);

  useEffect(() => setCursor(0), [filter]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const switchTo = useCallback((p: Project) => {
    setOpen(false);
    void activateProject(p.rootPath);
  }, []);

  const pin = (id: string) => {
    const updated = useProjects.getState().togglePin(id);
    if (updated) void mirrorProject(updated);
  };

  const commitRename = () => {
    if (renaming && draftName.trim()) {
      useProjects.getState().renameProject(renaming, draftName);
      const renamed = useProjects.getState().get(renaming);
      if (renamed) void mirrorProject(renamed);
    }
    setRenaming(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Projects"
      description="Each one keeps its own tabs, files and terminals."
      size="md"
    >
      <div className="projsw">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((i) => Math.min(visible.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              const p = visible[cursor];
              if (p && !missing.has(p.id)) {
                e.preventDefault();
                switchTo(p);
              }
            }
          }}
          placeholder="Name, path or branch"
          aria-label="Filter projects"
          autoFocus
        />

        {visible.length === 0 ? (
          <p className="projsw__empty">
            {projects.length === 0
              ? "Open a folder and it is remembered here."
              : `Nothing matches “${filter.trim()}”.`}
          </p>
        ) : (
          <ul className="projsw__list" ref={listRef}>
            {visible.map((p, i) => {
              const gone = missing.has(p.id);
              const branch = branches.get(p.id);
              return (
                <li
                  key={p.id}
                  data-index={i}
                  className={[
                    "projsw__row",
                    i === cursor && "projsw__row--cursor",
                    gone && "projsw__row--missing",
                  ].filter(Boolean).join(" ")}
                  onMouseMove={() => setCursor(i)}
                >
                  {renaming === p.id ? (
                    <Input
                      autoFocus
                      value={draftName}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename();
                        if (e.key === "Escape") {
                          // Only the rename, not the whole dialog.
                          e.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                      aria-label={`Rename ${p.name}`}
                    />
                  ) : (
                    <button type="button" className="projsw__main" onClick={() => switchTo(p)} disabled={gone}>
                      <span className="pnav__avatar" data-color={avatarIndex(p.id)} aria-hidden>
                        {p.rootPath ? initials(p.name) : <Icon name="file" size={11} />}
                      </span>
                      <span className="projsw__text">
                        <span className="projsw__name">
                          {p.name}
                          {branch && <span className="projsw__branch">{branch}</span>}
                        </span>
                        <span className="projsw__path">
                          <bdi>{p.rootPath ? `${gone ? "Folder not found: " : ""}${short(p.rootPath)}` : "Files opened without a folder"}</bdi>
                        </span>
                      </span>
                      <span className="projsw__meta">
                        {p.id === activeId ? "In front" : openIds.includes(p.id) ? "Open" : relativeTime(p.lastOpened)}
                      </span>
                    </button>
                  )}

                  <span className="projsw__actions">
                    <Button
                      variant="icon"
                      size="sm"
                      className={p.pinned ? "is-pinned" : undefined}
                      aria-label={`${p.pinned ? "Unpin" : "Pin"} ${p.name}`}
                      aria-pressed={p.pinned === true}
                      title={p.pinned ? "Unpin" : "Keep at the top"}
                      onClick={() => pin(p.id)}
                    >
                      <Icon name={p.pinned ? "unpin" : "pin"} size={14} />
                    </Button>
                    <Button
                      variant="icon"
                      size="sm"
                      aria-label={`Rename ${p.name}`}
                      title="Rename"
                      onClick={() => {
                        setDraftName(p.name);
                        setRenaming(p.id);
                      }}
                    >
                      <Icon name="pencil" size={14} />
                    </Button>
                    <Button
                      variant="icon"
                      size="sm"
                      aria-label={`Remove ${p.name} from the list`}
                      title="Remove from the list. The folder stays on disk."
                      onClick={() => window.dispatchEvent(
                        new CustomEvent("spark:project:close", { detail: { id: p.id, forget: true } }),
                      )}
                    >
                      <Icon name="trash" size={14} />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="projsw__foot">
          <Button variant="ghost" icon="git-branch" onClick={() => { setOpen(false); run("project.clone"); }}>Clone…</Button>
          <Button variant="ghost" icon="folder-plus" onClick={() => { setOpen(false); run("project.new"); }}>New project…</Button>
          <Button variant="primary" icon="open" onClick={() => { setOpen(false); run("file.openFolder"); }}>Open folder…</Button>
        </div>
      </div>
    </Dialog>
  );
});
