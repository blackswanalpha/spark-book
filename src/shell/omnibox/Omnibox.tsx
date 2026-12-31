/* ============================================================
   sparkBook · src/shell/omnibox/Omnibox.tsx

   Ctrl+K: one box for files, projects, sessions with agents, commands
   and starting something new. Ctrl+Shift+P opens it on commands alone. It takes
   keys from its first frame and goes without motion: it is used too
   often to wait for.
   ============================================================ */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as RD from "@radix-ui/react-dialog";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { useFocusReturn } from "@ui/useFocusReturn";
import { listProjectFiles } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { consoleSessions, type SessionCard } from "@bridge/console";
import type { CommandSpec } from "@commands/registry";
import { useProjects, type Project } from "@store/projects";
import { useRecents } from "@store/recents";
import { create, createNamed } from "@shell/create";
import { openPathAt } from "@shell/openDocument";
import { activateProject } from "@shell/projectSession";
import { highlightRuns } from "@shell/project/fuzzy";
import { avatarIndex, initials } from "@shell/projects/model";
import { goOn } from "@/console/launch";
import { rowsFor, type Action, type Row } from "./rows";
import "./Omnibox.css";

export const OPEN_EVENT = "spark:omnibox:open";

const NO_FILES: string[] = [];
const NO_SESSIONS: SessionCard[] = [];

export const Omnibox = memo(function Omnibox({ commands }: { commands: CommandSpec[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** The id of the row the user went to. Null is the first, whatever that is. */
  const [picked, setPicked] = useState<string | null>(null);
  const [listing, setListing] = useState<{ root: string; files: string[] } | null>(null);
  const [history, setHistory] = useState<{ root: string; cards: SessionCard[] } | null>(null);
  /** They came after something was typed: they are listed, but Enter keeps
      doing what it did. */
  const [late, setLate] = useState(false);
  const typed = useRef(false);
  const known = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const returnFocus = useFocusReturn(open);

  const projects = useProjects((s) => s.projects);
  const openIds = useProjects((s) => s.openIds);
  const frontId = useProjects((s) => s.activeId);
  const recents = useRecents((s) => s.paths);
  const root = projects.find((p) => p.id === frontId)?.rootPath ?? null;

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ query?: string } | undefined>).detail;
      setQuery(d?.query ?? "");
      setPicked(null);
      setLate(false);
      typed.current = false;
      pointer.current = null;
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  /* Both lists are read again on every opening. The last ones show until
     then, so files are there from the first key. */
  useEffect(() => {
    if (!open || !root) return;
    let gone = false;
    listProjectFiles(root).then((r) => { if (!gone) setListing({ root, files: r.files }); }, () => {});
    consoleSessions(root).then((cards) => {
      if (gone) return;
      if (known.current !== root && typed.current) setLate(true);
      known.current = root;
      setHistory({ root, cards });
    }, () => {});
    return () => { gone = true; };
  }, [open, root]);

  const files = listing && listing.root === root ? listing.files : NO_FILES;
  const sessions = history && history.root === root ? history.cards : NO_SESSIONS;
  const groups = useMemo(() => {
    if (!open) return [];
    const usable = commands.filter((c) => c.id !== "view.search" && c.enabled?.() !== false);
    // Open projects first, in the sidebar's order.
    const sorted = [
      ...openIds.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => p !== undefined),
      ...projects.filter((p) => !openIds.includes(p.id)),
    ];
    return rowsFor(query, { commands: usable, projects: sorted, frontId, root, files, recents, sessions, now: Date.now() });
  }, [open, query, commands, projects, openIds, frontId, root, files, recents, sessions]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  /* By its id: rows that arrive above it must not put another one under
     Enter, and when it goes there is none. */
  const first = Math.max(0, late ? rows.findIndex((r) => r.action.do !== "session") : 0);
  const cursor = picked === null ? first : rows.findIndex((r) => r.id === picked);

  useEffect(() => {
    listRef.current?.querySelector(`#omni-${cursor}`)?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows]);

  const perform = async (a: Action) => {
    switch (a.do) {
      case "command": return void commands.find((c) => c.id === a.id)?.run();
      case "project": return void (await activateProject(a.project.rootPath));
      case "session": return void (await goOn(a.card));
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
      const from = cursor < 0 && step < 0 ? 0 : cursor;
      setPicked(rows[(from + step + rows.length) % rows.length].id);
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
    if (last && (last.x !== e.clientX || last.y !== e.clientY)) setPicked(rows[i].id);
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
              aria-activedescendant={rows[cursor] ? `omni-${cursor}` : undefined}
              aria-label="Search files, projects, sessions and commands, or create something"
              placeholder="Find a file, switch project, run a command, or type “post Launch day”"
              spellCheck={false}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPicked(null); setLate(false); typed.current = true; }}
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
});

function RowIcon({ row }: { row: Row }) {
  if (row.action.do === "project" && row.action.project.rootPath) {
    const { id, name } = row.action.project;
    return <span className="pnav__avatar" data-color={avatarIndex(id)} aria-hidden>{initials(name)}</span>;
  }
  const name = row.action.do === "createFile" ? row.action.name : row.title;
  return <span className="omni__icon" aria-hidden>{row.icon ? <Icon name={row.icon} size={16} /> : <FileIcon name={name} size={16} />}</span>;
}
