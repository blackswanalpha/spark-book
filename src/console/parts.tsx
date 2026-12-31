/* ============================================================
   sparkBook · src/console/parts.tsx
   What every view of the console is made of: sections, rows, and words
   for when there is nothing or something went wrong.
   ============================================================ */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ContextMenu, type ContextMenuEntry } from "@ui/ContextMenu";
import { Icon } from "@ui/Icon";
import { keepKeyboard } from "./layout";

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="csec" aria-label={title}>
      <header className="csec__head">
        <h3>{title}</h3>
        {count !== undefined && <span className="csec__count">{count}</span>}
        {action}
      </header>
      {children}
    </section>
  );
}

/** Nothing to show, and what to do about it. */
export const Empty = ({ children }: { children: ReactNode }) => <p className="console__none">{children}</p>;

/** The host could not say. What it said before stays on screen. */
export function Trouble({ what, error, again }: { what: string; error: string; again: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // It goes when that worked.
  useLayoutEffect(() => {
    const el = button.current;
    return () => { if (el && document.activeElement === el) keepKeyboard(); };
  }, []);
  return (
    <div className="console__trouble" role="status">
      <Icon name="alert" size={14} />
      <p>{what} <span>{error}</span></p>
      <button ref={button} type="button" className="console__link" onClick={again}>Try again</button>
    </div>
  );
}

/** The keys of a list of rows: up and down, first and last. The rows are
    buttons, so Enter and Space are theirs. */
export function onRowsKey(e: KeyboardEvent<HTMLElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.findIndex((r) => r.contains(document.activeElement) || r.parentElement?.contains(document.activeElement));
  const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
  if (to === null || !rows[to] || e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  rows[to].focus();
}

export const Rows = ({ children, label }: { children: ReactNode; label?: string }) => (
  <ul className="crows" aria-label={label} onKeyDown={onRowsKey}>{children}</ul>
);

/** The first `most` rows, and all of them after a press. `rest` stands below
    the last one. */
export function FirstRows({ label, most, all, rest, children }: { label: string; most: number; all?: string; rest?: ReactNode; children: ReactNode[] }) {
  const [every, setEvery] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const cut = !every && children.length > most;
  const showAll = () => {
    setEvery(true);
    // The button is gone. Some rows have nothing to press.
    requestAnimationFrame(() => {
      const added = [...(list.current?.querySelectorAll("li") ?? [])].slice(most);
      (added.map((li) => li.querySelector<HTMLElement>("button")).find(Boolean) ?? list.current)?.focus();
    });
  };
  return (
    <>
      <div ref={list} tabIndex={-1}><Rows label={label}>{cut ? children.slice(0, most) : children}</Rows></div>
      {cut ? <button type="button" className="console__link console__more" onClick={showAll}>{all ?? `Show all ${children.length}`}</button> : rest}
    </>
  );
}

/** Something that a row can do. */
export interface Act { id: string; label: string; icon: string; run: () => void }

/** One thing in a list. A click does what is done most with it, the first
    of `acts` are buttons that show under the pointer, and all of them are
    in its menu. */
export function Row({ lead, title, about, note, aside, tone, onOpen, openLabel, acts = [], buttons = 2, thing }: {
  /** A mark of 16 px. */
  lead?: ReactNode;
  title: ReactNode;
  /** Facts, side by side on one line. */
  about?: ReactNode;
  /** A sentence, on two lines at most. */
  note?: ReactNode;
  aside?: ReactNode;
  tone?: "attention" | "busy" | "failed" | "quiet";
  onOpen: () => void;
  /** What a click does, for who does not see the row. */
  openLabel?: string;
  acts?: Act[];
  /** How many of `acts` get a button. */
  buttons?: number;
  /** Names what the row is about, for whoever has to find it again. */
  thing?: string;
}) {
  const id = useId();
  const entries: ContextMenuEntry[] = acts.map(({ id, label, icon }) => ({ id, label, icon }));
  const main = (
    <button type="button" id={id} data-row className="crow1__main" onClick={onOpen} title={openLabel}>
      {lead && <span className="crow1__lead" aria-hidden>{lead}</span>}
      <span className="crow1__title">{title}</span>
      {aside && <span className="crow1__aside">{aside}</span>}
      {about && <span className="crow1__about">{typeof about === "string" ? <span>{about}</span> : about}</span>}
      {note && <span className="crow1__note">{note}</span>}
    </button>
  );
  return (
    <li className="crow1" data-tone={tone} data-thing={thing}>
      {entries.length ? <ContextMenu entries={entries} onSelect={(id) => acts.find((a) => a.id === id)?.run()}>{main}</ContextMenu> : main}
      {buttons > 0 && acts.length > 0 && (
        <span className="crow1__acts">
          {acts.slice(0, buttons).map((a) => (
            <button key={a.id} type="button" className="console__btn" aria-label={a.label} aria-describedby={id} title={a.label} onClick={a.run}>
              <Icon name={a.icon} size={14} />
            </button>
          ))}
        </span>
      )}
    </li>
  );
}
