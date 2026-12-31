/* ============================================================
   sparkBook · src/console/views/history/SessionRow.tsx
   A session in the history: its title, where things stand or what was
   asked last, then when, on which branch, with which pull request.

   Not the `Row` of parts.tsx. The keyboard may be in the search field while
   the arrows go along the rows, so the row that is chosen says what a press
   does, and not the one that has the focus or lies under the pointer.
   ============================================================ */
import { memo, type MouseEvent } from "react";
import { Icon } from "@ui/Icon";
import { age } from "@studio/director/words";
import { ADAPTERS } from "../../../agents";
import { dollars, sameEntry, standing, wayOn } from "../../model";
import { excerpt, pieces, type Item } from "./find";

export const Found = ({ text, words }: { text: string; words: readonly string[] }) => (
  <>{pieces(text, words).map((t, i) => (i % 2 ? <mark key={i}>{t}</mark> : t))}</>
);

export type RowAct = "go" | "fork" | "look" | "mark" | "point" | "menu";

interface RowProps {
  item: Item;
  now: number;
  /** Enter acts on it. */
  chosen: boolean;
  marked: boolean;
  /** Some row is marked, so all of them show their box. */
  marking: boolean;
  /** Say which agent it was. */
  naming: boolean;
  on: (act: RowAct, item: Item, e: MouseEvent) => void;
}

const looksSame = (a: RowProps, b: RowProps) =>
  a.now === b.now && a.chosen === b.chosen && a.marked === b.marked && a.marking === b.marking && a.naming === b.naming && a.on === b.on
  && a.item.words === b.item.words && a.item.line?.text === b.item.line?.text && a.item.line?.who === b.item.line?.who
  && sameEntry(a.item.entry, b.item.entry);

export const SessionRow = memo(function SessionRow({ item, now, chosen, marked, marking, naming, on }: RowProps) {
  const { entry, line, words } = item;
  const stand = standing(entry);
  const main = wayOn(entry);
  const inner = (act: RowAct) => (e: MouseEvent) => { e.stopPropagation(); on(act, item, e); };
  return (
    <div
      role="row"
      id={`hist-${item.key}`}
      className="hrow"
      aria-selected={marked}
      data-chosen={chosen || undefined}
      data-tone={stand?.tone}
      onClick={(e) => on("go", item, e)}
      onMouseMove={(e) => on("point", item, e)}
      onContextMenu={(e) => on("menu", item, e)}
    >
      <span role="gridcell" className="hrow__gutter">
        {chosen || marking
          ? <label className="hrow__box" onClick={(e) => e.stopPropagation()}><input type="checkbox" tabIndex={-1} aria-label={`Mark ${entry.title}`} checked={marked} onChange={() => {}} onClick={inner("mark")} /></label>
          : stand && <i className="hrow__dot" aria-hidden />}
      </span>
      <span role="gridcell" className="hrow__body">
        <span className="hrow__top">
          <span className="hrow__title" title={entry.title}><Found text={entry.title} words={words} /></span>
          {chosen && (
            <span className="hrow__acts">
              <b>{main.label}</b>
              {main.way !== "fork" && (
                <button type="button" className="console__btn" tabIndex={-1} aria-label="Fork" title="Fork: go on in a copy (Ctrl+Enter)" onClick={inner("fork")}>
                  <Icon name="git-fork" size={14} />
                </button>
              )}
              <button type="button" className="console__btn" tabIndex={-1} aria-label="Look inside" title="Look inside (Right arrow)" onClick={inner("look")}>
                <Icon name="chevron-right" size={14} />
              </button>
            </span>
          )}
        </span>
        {line && (
          <span className={line.who ? "hrow__line is-said" : "hrow__line"}>
            {line.who && <b>{line.who === "you" ? "You" : ADAPTERS[entry.agent].name}: </b>}
            <Found text={excerpt(line.text, words)} words={words} />
          </span>
        )}
        <span className="hrow__meta">
          {stand && <span className="hrow__stand">{stand.says}</span>}
          {stand?.tone !== "busy" && <span>{age(entry.updated, now)}</span>}
          {entry.thread && <span><Icon name="agents" size={12} />Studio</span>}
          {entry.branch && <span className="hrow__branch"><Icon name="git-branch" size={12} /><bdi><Found text={entry.branch} words={words} /></bdi></span>}
          {entry.pulls.map((p) => <span key={p.url}><Icon name="git-pull-request" size={12} />#{p.number}</span>)}
          {entry.cost !== null && <span>{dollars(entry.cost)}</span>}
          {naming && <span>{ADAPTERS[entry.agent].name}</span>}
        </span>
      </span>
    </div>
  );
}, looksSame);
