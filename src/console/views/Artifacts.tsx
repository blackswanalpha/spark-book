/* ============================================================
   sparkBook · src/console/views/Artifacts.tsx
   Everything that came of the work in this project, whichever session
   made it: changed files, media, published pages and pull requests.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { stat } from "@bridge/commands";
import type { SessionCard } from "@bridge/console";
import { useShortPath } from "@shell/projects/homeDir";
import { isUnder } from "@store/explorer";
import { inside, plural, useNow } from "@studio/director/words";
import { kindOf, nameOf } from "@studio/kinds";
import { Thumb } from "@studio/library/Thumb";
import { useStudioMode } from "@studio/mode";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { useLive, useMade, useSessions } from "../data";
import { FOCUS_EVENT, useConsole } from "../layout";
import { byDay } from "../model";
import { Empty, Row, Trouble, onRowsKey, type Act } from "../parts";
import { copy, openFile, openPage, showInFolder } from "./artifacts/does";
import { Folder } from "./artifacts/Folder";
import { KINDS, isOf, itemsOf, matches, type Item, type Kind } from "./artifacts/items";
import { usePlace, useScrolled } from "./artifacts/place";
import { STEP, useReading } from "./artifacts/reading";
import "./Artifacts.css";

/** Drawn at once. More come with the button under them. */
const PAGE = 60;
const FRESH = { query: "", kind: null as Kind | null, rows: PAGE, sessions: STEP };

/** Which of `paths` are not there any more. */
function useGone(paths: string[]): [ReadonlySet<string>, () => void] {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const key = paths.join("\n");
  const look = useCallback(async () => {
    const missing = await Promise.all(key.split("\n").filter(Boolean).map((p) =>
      stat(p).then(() => [], (e: { kind?: string } | null) => (e?.kind === "NotFound" ? [p] : []))));
    return new Set(missing.flat());
  }, [key]);
  useEffect(() => {
    let left = false;
    const ask = () => void look().then((g) => { if (!left) setGone(g); });
    ask();
    window.addEventListener("focus", ask);
    return () => { left = true; window.removeEventListener("focus", ask); };
  }, [look]);
  return [gone, () => void look().then(setGone)];
}

export function Artifacts({ root }: { root: string }) {
  const sessions = useSessions(root);
  const live = useLive(root);
  const made = useMade(root);
  const [at, put] = usePlace(`artifacts ${root}`, FRESH);
  const reading = useReading(sessions.data, at.sessions, !useStudioMode());
  const now = useNow(60_000);
  const short = useShortPath();
  const scroll = useScrolled(`artifacts ${root}`);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focus = () => field.current?.focus();
    window.addEventListener(FOCUS_EVENT, focus);
    return () => window.removeEventListener(FOCUS_EVENT, focus);
  }, []);

  const items = useMemo(
    () => itemsOf(root, sessions.data ?? [], live.data ?? [], reading.found, (made.data ?? []).filter((m) => kindOf(m.path))),
    [root, sessions.data, live.data, reading.found, made.data],
  );
  const kinds = useMemo(() => KINDS.filter((k) => items.some((i) => isOf(i, k.id))), [items]);
  const kind = kinds.some((k) => k.id === at.kind) ? at.kind : null;
  const query = at.query.trim();
  const shown = useMemo(() => items.filter((i) => (!kind || isOf(i, kind)) && matches(i, query, root)), [items, kind, query, root]);
  const seen = shown.slice(0, at.rows);
  // What is among the media was seen on the disk just now.
  const [gone, lookAgain] = useGone(seen.flatMap((i) => (i.kind === "file" && !i.media ? [i.id] : [])));

  const folderOf = (path: string) => {
    const folder = path.slice(0, -nameOf(path).length - 1);
    return folder === root ? nameOf(root) : isUnder(folder, root) ? inside(folder, root) : short(folder);
  };
  const more = () => {
    put({ rows: at.rows + PAGE });
    // On with the first of the new ones: the button is gone, or further down.
    requestAnimationFrame(() => scroll.current?.querySelectorAll<HTMLElement>("[data-row]")[at.rows]?.focus());
  };
  const onFieldKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && at.query) { e.preventDefault(); put({ query: "", rows: PAGE }); }
    if (e.key === "ArrowDown") { e.preventDefault(); scroll.current?.querySelector<HTMLElement>("[data-row]")?.focus(); }
  };

  const total = sessions.data?.length ?? 0;
  const busy = reading.done < reading.asked;
  const waiting = (!sessions.data && !sessions.error) || (!made.data && !made.error) || busy;
  return (
    <>
      <div className="arts__top">
        <div className="arts__find">
          <Icon name="search" size={14} />
          <input
            ref={field} placeholder="Find by name" aria-label="Find artifacts by name" spellCheck={false} autoComplete="off"
            value={at.query} onChange={(e) => put({ query: e.target.value, rows: PAGE })} onKeyDown={onFieldKey}
          />
          {at.query && (
            <button type="button" className="console__btn" aria-label="Clear the field" title="Clear the field (Esc)" onClick={() => { put({ query: "", rows: PAGE }); field.current?.focus(); }}>
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
        {kinds.length > 1 && (
          <div className="arts__kinds" role="group" aria-label="Kind">
            {[{ id: null, label: "All" }, ...kinds].map((k) => (
              <button key={k.label} type="button" aria-pressed={kind === k.id} onClick={() => put({ kind: k.id, rows: PAGE })}>{k.label}</button>
            ))}
          </div>
        )}
      </div>
      <p className="visually-hidden" role="status">{query && plural(shown.length, "artifact")}</p>
      <div
        className="console__scroll arts" ref={scroll}
        onKeyDown={(e) => { if (e.currentTarget.contains(e.target as Node)) onRowsKey(e); }}
      >
        {sessions.error && <Trouble what="The sessions could not be read." error={sessions.error} again={sessions.again} />}
        {made.error && <Trouble what="The media could not be read." error={made.error} again={made.again} />}
        {reading.failed.length > 0 && (
          <Trouble
            what={reading.failed.length > 1 ? `${reading.failed.length} sessions could not be read.` : `“${reading.failed[0].card.title}” could not be read.`}
            error={reading.failed[0].error} again={reading.again}
          />
        )}
        {items.length === 0 && (waiting
          ? <Empty>Looking for what was made here…</Empty>
          : !sessions.error && !made.error && <Empty>Nothing was found yet. Media, published pages, pull requests and files that agents changed with their edit tools show here.</Empty>)}
        {items.length > 0 && shown.length === 0 && <Empty>Nothing here has that name.</Empty>}
        {byDay(seen, (i) => i.t, now).map(({ day, items: ofDay }) => (
          <section key={day} aria-label={day}>
            <h3 className="arts__day">{day}</h3>
            <ul className="crows">
              {ofDay.map((i) => <ItemRow key={i.id} item={i} where={i.kind === "file" ? folderOf(i.id) : i.where} gone={gone.has(i.id)} onMissing={() => { lookAgain(); made.again(); }} />)}
            </ul>
          </section>
        ))}
        {kind === "file" && shown.length <= at.rows && <Empty>These were changed with an agent’s edit tools. What agents wrote with shell commands is not known here.</Empty>}
        {shown.length > at.rows && <button type="button" className="console__link arts__more" onClick={more}>Show {Math.min(PAGE, shown.length - at.rows)} more</button>}
      </div>
      {total > 0 && (
        <footer className="arts__foot">
          <p role="status">
            {busy ? `Reading session ${reading.done + 1} of ${reading.asked}…`
              : total > at.sessions ? `${at.sessions} of ${total} sessions read` : total > 1 ? `All ${total} sessions read` : "One session read"}
          </p>
          {!busy && total > at.sessions && <button type="button" className="console__link" onClick={() => put({ sessions: at.sessions + STEP })}>Read older sessions</button>}
        </footer>
      )}
    </>
  );
}

const look = ({ agent, id }: SessionCard) => useConsole.getState().look({ agent, id });

function ItemRow({ item, where, gone, onMissing }: { item: Item; where: string; gone: boolean; onMissing: () => void }) {
  const { session, id } = item;
  const file = item.kind === "file";
  const open = async () => {
    if (!file) openPage(id);
    // There is nothing to open, but the session still knows what was in it.
    else if (gone) { if (session) look(session); }
    else if (!(await openFile(id))) onMissing();
  };
  const acts: Act[] = [
    ...(session ? [{ id: "session", label: "Open the session", icon: "agents", run: () => look(session) }] : []),
    ...(file && !gone ? [{ id: "folder", label: "Show in the folder", icon: "folder", run: () => showInFolder(id) }] : []),
    { id: "copy", label: file ? "Copy the path" : "Copy the address", icon: file ? "copy-path" : "link", run: () => void copy(file ? "path" : "address", id) },
  ];
  const picture = file && item.media && kindOf(id) === "image" ? item.media : null;
  return (
    <Row
      lead={picture ? <Thumb file={picture} /> : file ? <FileIcon name={item.name} size={18} /> : <Icon name={item.kind === "page" ? "globe" : "git-pull-request"} size={18} />}
      title={item.name} tone={gone ? "quiet" : undefined}
      about={<>{gone ? <span className="arts__gone">Deleted or moved</span> : <Folder path={where} />}{session && <span>{!file || item.edited ? "by" : "during"} {session.title}</span>}</>}
      thing={id} onOpen={() => void open()} openLabel={gone ? "Open the session that changed it" : id} acts={acts}
    />
  );
}
