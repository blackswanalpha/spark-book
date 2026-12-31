/* ============================================================
   sparkBook · src/console/views/History.tsx
   Every conversation with an agent in this project. A press goes on with
   one in a terminal.

   One row is chosen, by name and not by its place. The arrows move it from
   the search field and from the list alike, and the focus is on one of
   those two and never on a row. So the choice, what Enter does and what is
   lit cannot be three different rows.
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useThreads } from "@store/threads";
import { Button } from "@ui/Button";
import { ContextMenuRoot, ContextMenuSurface, ContextMenuTrigger, type ContextMenuEntry } from "@ui/ContextMenu";
import { Icon } from "@ui/Icon";
import { plural, useNow } from "@studio/director/words";
import { useLive, useSessions } from "../data";
import { FOCUS_EVENT, useConsole } from "../layout";
import { byDay, entriesOf, keyOf, wayOn } from "../model";
import { Empty, Trouble } from "../parts";
import { copy } from "../does";
import { useHeld, usePointerHold } from "../useHeld";
import { copyCommand, resume, resumeAll } from "./history/acts";
import { Filters } from "./history/Filters";
import { choices, insideOf, itemOf, markOne, markTo, matches, NO_MARKS, passes, wordsOf, type Item } from "./history/find";
import { change, FIRST_FOUND, narrow, PAGE, placeOf, scrolls, takesKeysBack, usePlace } from "./history/place";
import { SessionRow, type RowAct } from "./history/SessionRow";
import { useSearch } from "./history/useSearch";
import "./History.css";

export function History({ root }: { root: string }) {
  const sessions = useSessions(root);
  const live = useLive(root);
  const threads = useThreads((s) => s.threads);
  const now = useNow(60_000);
  const place = usePlace(root);
  const { chosen, marks, most } = place;

  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  /** The keys chose the row last, so it has to be in sight. */
  const byKeys = useRef(false);
  const [menuFor, setMenuFor] = useState<Item | null>(null);

  const query = place.query.trim();
  const words = useMemo(() => wordsOf(query), [query]);
  // The session that was written to last is the first. Not under a pointer.
  const pointing = usePointerHold();
  const cards = useHeld(sessions.data, pointing.held && sessions.data !== null);
  const entries = useMemo(() => entriesOf(cards ?? [], live.data ?? [], threads), [cards, live.data, threads]);
  const from = useMemo(() => choices(entries), [entries]);
  // A filter whose choice is gone would hide everything, with no way to see why.
  const agent = place.agent && from.agents.includes(place.agent) ? place.agent : null;
  const branch = place.branch && from.branches.includes(place.branch) ? place.branch : null;
  const pulls = place.pulls && from.pulls;

  const passing = useMemo(() => entries.filter((e) => passes(e, { agent, branch, pulls })), [entries, agent, branch, pulls]);
  const found = useMemo(() => passing.filter((e) => matches(e, words)).map((e) => itemOf(e, words)), [passing, words]);
  const search = useSearch(root, query);
  const inside = useMemo(
    () => insideOf(query, search.data?.hits ?? [], passing, new Set(found.map((i) => i.key))),
    [query, search.data, passing, found],
  );
  const drawn = useMemo(() => found.slice(0, most), [found, most]);
  const days = useMemo(() => byDay(drawn, (i) => i.entry.updated, now), [drawn, now]);
  // Past the last row that is drawn come the hits, or in the whole history more sessions.
  const order = useMemo(() => (query ? [...drawn, ...inside] : found), [query, drawn, inside, found]);
  const at = order.findIndex((i) => i.key === chosen);
  const current = at < 0 ? null : order[at];
  const marked = entries.filter((e) => marks.keys.has(keyOf(e)));

  /** Another list, from its top. */
  const only = (to: Parameters<typeof narrow>[1]) => {
    narrow(root, to);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  /** The bar goes, and the keyboard may have been in it. */
  const clearMarks = () => {
    change(root, { marks: NO_MARKS });
    if (document.activeElement !== field.current) list.current?.focus({ preventScroll: true });
  };
  const choose = (to: number) => {
    const item = order[to];
    if (!item) return;
    byKeys.current = true;
    change(root, { chosen: item.key, ...(!query && to >= most ? { most: to + PAGE } : {}) });
  };

  useEffect(() => {
    const onFocus = () => { field.current?.focus(); field.current?.select(); };
    window.addEventListener(FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_EVENT, onFocus);
  }, []);

  /* Back where the user was, once there are rows to stand among. */
  const ready = sessions.data !== null;
  useLayoutEffect(() => {
    if (!ready || !scroller.current) return;
    scroller.current.scrollTop = scrolls.get(root) ?? 0;
    if (takesKeysBack()) list.current?.focus({ preventScroll: true });
  }, [ready, root]);

  const someMarked = marked.length > 0;
  useEffect(() => {
    if (byKeys.current && chosen) document.getElementById(`hist-${chosen}`)?.scrollIntoView({ block: "nearest" });
  }, [chosen, someMarked]);

  const look = ({ entry }: Item) => useConsole.getState().look({ agent: entry.agent, id: entry.id });

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const typing = e.target === field.current;
    // A menu hangs on the page and not in here, and has an Escape of its own.
    if (e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node)) return;
    // Buttons have keys of their own, but the way out is the same everywhere.
    if (!typing && e.target !== list.current && e.key !== "Escape") return;
    const ctrl = e.ctrlKey || e.metaKey;
    const plain = !ctrl && !e.altKey;
    const act = (): boolean => {
      switch (e.key) {
        case "ArrowDown":
        case "ArrowUp": {
          if (!plain) return false;
          const to = at + (e.key === "ArrowDown" ? 1 : -1);
          if (to === -1 && !e.shiftKey) {
            change(root, { chosen: null });
            field.current?.focus();
          } else if (e.shiftKey && current && order[to]) {
            change(root, { marks: markTo(marks, order.map((i) => i.key), current.key, order[to].key) });
            choose(to);
          } else choose(to);
          return true;
        }
        case "Home":
        case "End":
          if (typing || !plain) return false;
          choose(e.key === "Home" ? 0 : order.length - 1);
          return true;
        case "Enter":
          if (e.repeat || e.altKey) return true;
          // The first press after typing only chooses: a search is often sent off with Enter.
          if (!current) choose(0);
          else void resume(current.entry, ctrl ? "fork" : wayOn(current.entry).way);
          return true;
        case "ArrowRight": {
          const { selectionStart, selectionEnd, value } = field.current ?? {};
          if (!current || !plain || e.shiftKey) return false;
          if (typing && (selectionStart !== value?.length || selectionEnd !== value?.length)) return false;
          look(current);
          return true;
        }
        case "x":
          if (typing || !plain || !current) return false;
          change(root, { marks: markOne(marks, current.key) });
          return true;
        case "Escape":
          if (someMarked) clearMarks();
          else if (place.query) only({ query: "" });
          else return false;
          return true;
        case "ContextMenu":
        case "F10": {
          if (!current || (e.key === "F10" && !e.shiftKey)) return false;
          // The browser would open it on the field or the list, where the focus is.
          const row = document.getElementById(`hist-${current.key}`);
          const box = row?.getBoundingClientRect();
          if (box) row?.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 32, clientY: box.top + 24 }));
          return true;
        }
        default:
          return false;
      }
    };
    if (!act()) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const latest = useRef<(act: RowAct, item: Item, e: MouseEvent) => void>(() => {});
  latest.current = (act, item, e) => {
    const range = () => change(root, { chosen: item.key, marks: markTo(marks, order.map((i) => i.key), current?.key ?? item.key, item.key) });
    const one = () => change(root, { chosen: item.key, marks: markOne(marks, item.key) });
    if (act === "point") {
      // The list moves under a pointer that stands still, and the browser
      // reports the row that lands there. Only real movement counts.
      const last = pointer.current;
      pointer.current = { x: e.clientX, y: e.clientY };
      if (!last || (last.x === e.clientX && last.y === e.clientY)) return;
      byKeys.current = false;
      if (chosen !== item.key) change(root, { chosen: item.key });
    } else if (act === "menu") {
      setMenuFor(item);
      change(root, { chosen: item.key });
    } else if (act === "mark") (e.shiftKey ? range : one)();
    else if (act === "look") look(item);
    else if (act === "fork") void resume(item.entry, "fork");
    else if (e.shiftKey) range();
    else if (e.ctrlKey || e.metaKey) one();
    // The second half of a double click.
    else if (e.detail < 2) void resume(item.entry, wayOn(item.entry).way);
  };
  const on = useCallback((act: RowAct, item: Item, e: MouseEvent) => latest.current(act, item, e), []);

  const main = menuFor && wayOn(menuFor.entry);
  const menu: ContextMenuEntry[] = main ? [
    { id: "go", label: main.label, icon: main.label === "Show" ? "terminal" : main.way === "fork" ? "git-fork" : "play", shortcut: "Enter" },
    ...(main.way === "fork" ? [] : [{ id: "fork", label: "Fork", icon: "git-fork", shortcut: "Ctrl+Enter" }]),
    { id: "look", label: "Look inside", icon: "eye", shortcut: "→" },
    { id: "mark", label: marks.keys.has(menuFor.key) ? "Remove the mark" : "Mark", icon: "check", shortcut: "X" },
    { separator: true, id: "s" },
    { id: "command", label: "Copy command", icon: "copy" },
    { id: "id", label: "Copy session id", icon: "copy" },
  ] : [];
  const onMenu = (id: string) => {
    if (!menuFor || !main) return;
    const { entry, key } = menuFor;
    if (id === "go") void resume(entry, main.way);
    else if (id === "fork") void resume(entry, "fork");
    else if (id === "look") look(menuFor);
    else if (id === "mark") change(root, { marks: markOne(marks, key) });
    else if (id === "command") void copyCommand(entry);
    else void copy(entry.id, "the session id");
  };

  const rows = (items: Item[]): ReactNode => items.map((item) => (
    <SessionRow
      key={item.key} item={item} now={now} on={on}
      // Where nearly all are of one agent, only the others need a name.
      naming={from.agents.length > 0 && item.entry.agent !== from.agents[0]}
      chosen={item.key === chosen} marked={marks.keys.has(item.key)} marking={someMarked}
    />
  ));

  const trouble = sessions.error && <Trouble what="The history could not be read." error={sessions.error} again={sessions.again} />;
  if (sessions.data && !sessions.data.length) {
    return trouble || <Empty>No conversations yet. Start Claude Code or Codex in this folder, and you can go on with it from here.</Empty>;
  }

  const filtered = agent !== null || branch !== null || pulls;
  const looking = search.asks && !search.data && !search.error;
  const nothing = ready && !order.length;
  return (
    <div className="hist" onKeyDown={onKey}>
      <div className="hist__find">
        <Icon name="search" size={14} />
        <input
          ref={field}
          role="combobox"
          aria-expanded={order.length > 0}
          aria-haspopup="grid"
          aria-controls="hist-list"
          aria-activedescendant={current ? `hist-${current.key}` : undefined}
          aria-label="Search the conversations"
          aria-describedby="hist-keys"
          placeholder="Search the conversations"
          spellCheck={false}
          autoComplete="off"
          value={place.query}
          onChange={(e) => only({ query: e.target.value })}
        />
        {place.query && (
          <button type="button" className="console__btn" aria-label="Clear the search" title="Clear the search (Esc)" onClick={() => { only({ query: "" }); field.current?.focus(); }}>
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      <p id="hist-keys" className="visually-hidden">The arrows go along the sessions. Enter goes on with one in a terminal, Ctrl+Enter forks it, the right arrow looks inside.</p>
      <Filters by={{ agent, branch, pulls }} from={from} onChange={(to) => only(to)} />
      {trouble}

      <div
        className="console__scroll hist__scroll"
        ref={scroller}
        onScroll={(e) => {
          const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
          scrolls.set(root, scrollTop);
          if (!query && most < found.length && scrollHeight - scrollTop - clientHeight < 800) change(root, { most: most + PAGE });
        }}
      >
        {!ready && !trouble && <Empty>Reading the history…</Empty>}
        {order.length > 0 && (
          <ContextMenuRoot>
            <ContextMenuTrigger asChild>
              <div
                ref={list}
                id="hist-list"
                className="hist__list"
                role="grid"
                aria-label="Sessions"
                aria-multiselectable
                {...pointing.on}
                aria-activedescendant={current ? `hist-${current.key}` : undefined}
                tabIndex={0}
                onFocus={(e) => { if (e.target === e.currentTarget && !placeOf(root).chosen) choose(0); }}
                // A press leaves the keyboard in the field, or brings it here from elsewhere.
                onMouseDown={(e) => {
                  e.preventDefault();
                  const row = (e.target as Element).closest(".hrow");
                  if (!row || document.activeElement === field.current) return;
                  change(root, { chosen: row.id.slice("hist-".length) });
                  list.current?.focus({ preventScroll: true });
                }}
                // What the pointer chose goes with it. Enter in the field must not start it later.
                onMouseLeave={() => { if (!byKeys.current && list.current?.dataset.state !== "open") change(root, { chosen: null }); }}
                onContextMenu={(e) => { if (!(e.target as Element).closest(".hrow")) e.preventDefault(); }}
              >
                {days.map((d) => (
                  <div key={d.day} role="rowgroup" aria-label={d.day}>
                    <div className="hist__day" aria-hidden>{d.day}</div>
                    {rows(d.items)}
                  </div>
                ))}
                {query && found.length > FIRST_FOUND && (
                  <div role="row" className="hist__more">
                    <span role="gridcell">
                      <button type="button" className="console__link" aria-expanded={most >= found.length} onClick={() => change(root, { most: most >= found.length ? FIRST_FOUND : Infinity })}>
                        {most >= found.length ? "Show fewer" : `Show ${found.length - most} more`}
                      </button>
                    </span>
                  </div>
                )}
                {inside.length > 0 && (
                  <div role="rowgroup" aria-label="Inside conversations">
                    <div className="hist__day" aria-hidden>Inside conversations</div>
                    {rows(inside)}
                  </div>
                )}
              </div>
            </ContextMenuTrigger>
            <ContextMenuSurface entries={menu} onSelect={onMenu} />
          </ContextMenuRoot>
        )}
        {search.error && <Trouble what="The conversations could not be searched." error={search.error} again={search.again} />}
        <div role="status" className="hist__says">
          {ready && looking && <p>Looking inside the conversations…</p>}
          {!looking && !search.error && nothing && (
            <p>
              {query ? `Nothing found for “${query}”${filtered ? " with this filter" : ""}.` : "No session passes this filter."}
              {filtered && <button type="button" className="console__link" onClick={() => { only({ agent: null, branch: null, pulls: false }); field.current?.focus(); }}>Clear the filter</button>}
            </p>
          )}
          {search.data?.truncated && <p>The search stopped early, so there may be more. Another word narrows it down.</p>}
          {query && order.length > 0 && <p className="visually-hidden">{plural(found.length, "session")}, {inside.length} more inside conversations.</p>}
        </div>
      </div>

      {someMarked && (
        <div className="hist__bar" role="group" aria-label="Marked sessions">
          <Button variant="primary" onClick={() => { change(root, { marks: NO_MARKS }); void resumeAll(marked); }}>{`Resume ${marked.length}`}</Button>
          <Button variant="ghost" title="Clear the marks (Esc)" onClick={clearMarks}>Clear</Button>
        </div>
      )}
    </div>
  );
}
