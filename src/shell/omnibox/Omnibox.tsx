/* ============================================================
   sparkBook · src/shell/omnibox/Omnibox.tsx

   Ctrl+K: one box for files, projects, commands and starting
   something new. Ctrl+Shift+P opens it on commands alone. It appears
   and goes without motion: it is used too often to wait for.
   ============================================================ */
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as RD from "@radix-ui/react-dialog";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { useFocusReturn } from "@ui/useFocusReturn";
import { listProjectFiles } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import type { CommandSpec } from "@commands/registry";
import { useDocs } from "@store/documents";
import { useProjects, type Project } from "@store/projects";
import { useRecents } from "@store/recents";
import { create, createNamed } from "@shell/create";
import { NEEDS_FILE } from "@shell/MenuBar";
import { openPathAt } from "@shell/openDocument";
import { activateProject } from "@shell/projectSession";
import { highlightRuns } from "@shell/project/fuzzy";
import { avatarIndex, initials } from "@shell/projects/model";
import { rowsFor, type Action, type Row } from "./rows";
import "./Omnibox.css";

export const OPEN_EVENT = "spark:omnibox:open";

const NO_FILES: string[] = [];

export function Omnibox({ commands }: { commands: CommandSpec[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [listing, setListing] = useState<{ root: string; files: string[] } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const returnFocus = useFocusReturn(open);

  const projects = useProjects((s) => s.projects);
  const openIds = useProjects((s) => s.openIds);
  const frontId = useProjects((s) => s.activeId);
  const recents = useRecents((s) => s.paths);
  const hasFile = useDocs((s) => s.active !== null);
  const root = projects.find((p) => p.id === frontId)?.rootPath ?? null;

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ query?: string } | undefined>).detail;
      setQuery(d?.query ?? "");
      setCursor(0);
      pointer.current = null;
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  /* The list is read again on every opening. The last one shows until
     then, so files are there from the first key. */
  useEffect(() => {
    if (!open || !root) return;
    let gone = false;
    listProjectFiles(root).then((r) => { if (!gone) setListing({ root, files: r.files }); }, () => {});
    return () => { gone = true; };
  }, [open, root]);

  const files = listing && listing.root === root ? listing.files : NO_FILES;
  const groups = useMemo(() => {
    if (!open) return [];
    const usable = commands.filter((c) => c.id !== "view.search" && (hasFile || !NEEDS_FILE.has(c.id)));
    // Open projects first, in the sidebar's order.
    const sorted = [
      ...openIds.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => p !== undefined),
      ...projects.filter((p) => !openIds.includes(p.id)),
    ];
    return rowsFor(query, { commands: usable, projects: sorted, frontId, root, files, recents });
  }, [open, query, commands, hasFile, projects, openIds, frontId, root, files, recents]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  useEffect(() => {
    listRef.current?.querySelector(`#omni-${cursor}`)?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows]);

  const perform = async (a: Action) => {
    switch (a.do) {
      case "command": return void commands.find((c) => c.id === a.id)?.run();
      case "project": return void (await activateProject(a.project.rootPath));
      case "file": return void (await openPathAt(a.path, a.line, a.col));
      case "create": return void (await create(a.kind, a.title));
      case "createFile": return void (await createNamed(a.name));
    }
  };
  const choose = (row: Row | undefined) => {
    if (!row) return;
    // Closed first: while the box is open Radix pulls the keyboard back
    // from whatever the choice gives it to.
    flushSync(() => setOpen(false));
    perform(row.action).catch((e) => window.dispatchEvent(new CustomEvent("spark:toast:error", {
      detail: { title: `Could not open ${row.title}`, body: hostErrorMessage(e) },
    })));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && rows.length) {
      e.preventDefault();
      setCursor((i) => (i + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[cursor]);
    }
  };

  /* The list moves under a pointer that is standing still, and the
     browser reports the row that lands there. Only real movement counts. */
  const onPointer = (e: React.MouseEvent, i: number) => {
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (last && (last.x !== e.clientX || last.y !== e.clientY)) setCursor(i);
  };

  let index = -1;
  return (
    <RD.Root open={open} onOpenChange={setOpen}>
      <RD.Portal>
        <RD.Overlay className="omni__backdrop" />
        <RD.Content className="omni" aria-describedby={undefined} onCloseAutoFocus={returnFocus}>
          <RD.Title className="visually-hidden">Search or create</RD.Title>
          <div className="omni__field">
            <Icon name="search" size={16} />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls="omni-list"
              aria-activedescendant={rows.length ? `omni-${cursor}` : undefined}
              aria-label="Search files, projects and commands, or create something"
              placeholder="Find a file, switch project, run a command, or type “post Launch day”"
              spellCheck={false}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
              onKeyDown={onKeyDown}
            />
          </div>
          <div className="omni__list" id="omni-list" role="listbox" aria-label="Results" ref={listRef}>
            {rows.length === 0 && <p className="omni__empty">No command matches “{query.replace(/^>\s*/, "")}”.</p>}
            {groups.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <div className="omni__group" aria-hidden>{g.title}</div>
                {g.rows.map((row) => {
                  const i = ++index;
                  return (
                    <div
                      key={row.id}
                      id={`omni-${i}`}
                      role="option"
                      aria-selected={i === cursor}
                      className="omni__row"
                      onMouseMove={(e) => onPointer(e, i)}
                      onClick={() => choose(row)}
                    >
                      <RowIcon row={row} />
                      <span className="omni__title">
                        {highlightRuns(row.title, row.hits).map((r, n) => (r.hit ? <mark key={n}>{r.text}</mark> : r.text))}
                      </span>
                      {row.detail && <span className="omni__detail"><bdi>{row.detail}</bdi></span>}
                      {row.shortcut && <kbd className="omni__kbd">{row.shortcut}</kbd>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <footer className="omni__foot">
            <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>
            <span><kbd>Enter</kbd> open</span>
            <span><kbd>&gt;</kbd> commands only</span>
          </footer>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

function RowIcon({ row }: { row: Row }) {
  if (row.action.do === "project" && row.action.project.rootPath) {
    const { id, name } = row.action.project;
    return <span className="pnav__avatar" data-color={avatarIndex(id)} aria-hidden>{initials(name)}</span>;
  }
  const name = row.action.do === "createFile" ? row.action.name : row.title;
  return <span className="omni__icon" aria-hidden>{row.icon ? <Icon name={row.icon} size={16} /> : <FileIcon name={name} size={16} />}</span>;
}
