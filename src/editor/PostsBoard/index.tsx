/* ============================================================
   sparkBook · src/editor/PostsBoard/index.tsx

   The `*.post.md` files of a project, by status or by day. Moving a post
   changes that one field of its file.
   ============================================================ */
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { useWidthSteps } from "@ui/useWidthSteps";
import { chosenMark, glide, motion } from "@motion/index";
import { openPath } from "@shell/openDocument";
import { POST_STATUSES, type Post, type PostPatch, type PostStatus } from "@/content/post";
import { STATUS_ICON, STATUS_LABEL } from "../SocialComposer/statuses";
import { toast } from "../SocialComposer/toast";
import { atDay, dayLabel, dayOf, fullDayLabel, monthDays, monthLabel, shiftDay, shiftMonth, todayIs, weekdayLabel } from "../SocialComposer/when";
import { Card, titleOf } from "./Card";
import { useCardDrag } from "./drag";
import { usePosts, type Entry } from "./posts";
import "../SocialComposer/SocialComposer.css";
import "./PostsBoard.css";

export interface PostsBoardProps {
  root: string;
  /** The project's `.post.md` files. */
  paths: string[];
  onCreate?: (init: { status?: PostStatus; date?: string }) => void;
}

type View = "board" | "calendar";
const VIEW_KEY = "spark.posts.view";
/** Posted posts shown before the rest are asked for. */
const RECENT = 12;
/** Widths where the layout changes, see PostsBoard.css. */
const WIDTHS = [480, 700, 760, 1060];

/** By date, those without one last. */
const byDate = (a: Entry, b: Entry) =>
  (a.post.date ?? "9").localeCompare(b.post.date ?? "9") || titleOf(a.path, a.post).localeCompare(titleOf(b.path, b.post));
const latestFirst = (a: Entry, b: Entry) =>
  (b.post.date ?? "0").localeCompare(a.post.date ?? "0") || titleOf(a.path, a.post).localeCompare(titleOf(b.path, b.post));

/** Make `change` and let the cards in sight glide to where it puts them. One
    that is being dropped starts from its `ghost`. */
function rearrange(box: HTMLElement, change: () => void, held?: { path: string; ghost: HTMLElement }): void {
  const cards = () => new Map([...box.querySelectorAll<HTMLElement>("[data-path]")]
    .map((el) => [el.dataset.path!, el.closest<HTMLElement>(".pb-card")!]));
  const inSight = (card: HTMLElement) => {
    const { top, bottom } = card.getBoundingClientRect();
    return bottom > 0 && top < window.innerHeight;
  };
  const going = [...cards()].filter(([path, card]) => path === held?.path || inSight(card));
  const els = going.map(([path, card]) => (path === held?.path ? held.ghost : card));
  glide(els, () => {
    flushSync(change);
    // A card that goes to another column is a new element there.
    const now = cards();
    going.forEach(([path], i) => { els[i] = now.get(path) ?? els[i]; });
  });
}

/** The month on show when the board was last there, and whose. */
let lastLooked: { root: string; month: string } | null = null;

export function PostsBoard({ root, paths, onCreate }: PostsBoardProps) {
  const { entries, loaded, failed, reload, change } = usePosts(paths);
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "calendar" ? "calendar" : "board"));
  const [said, setSaid] = useState("");
  const el = useRef<HTMLDivElement>(null);
  const id = useId();
  useWidthSteps(el, WIDTHS);
  const refocus = useRef<string | null>(null);

  // Opening a post unmounts the board. Another project starts at this month.
  const [looked, setLooked] = useState(lastLooked);
  const month = looked?.root === root ? looked.month : todayIs().slice(0, 7);
  const setMonth = useCallback((to: string) => setLooked(lastLooked = { root, month: to }), [root]);
  /** How often the month was turned by its buttons, and which way last. */
  const [turned, setTurned] = useState({ times: 0, by: 0 });
  const turnTo = (to: string) => {
    if (to !== month) setTurned(({ times }) => ({ times: times + 1, by: to < month ? -1 : 1 }));
    setMonth(to);
  };
  const toToday = () => {
    flushSync(() => turnTo(todayIs().slice(0, 7)));
    el.current?.querySelector("[data-today]")?.scrollIntoView?.({ block: "nearest" });
  };

  /** Posted posts from before the latest ones are shown too. */
  const [older, setOlder] = useState(false);

  // A card that moves is drawn anew in its new place, without the focus.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const cards = el.current?.querySelectorAll<HTMLElement>("[data-path]") ?? [];
    const card = [...cards].find((c) => c.dataset.path === refocus.current);
    // Marked as posted with an old date or none, it goes to the held back ones.
    if (!card && view === "board" && !older) return setOlder(true);
    card?.focus();
    refocus.current = null;
  }, [entries, month, view, older]);

  const move = (path: string, patch: PostPatch, where: string, ghost?: HTMLElement) => {
    const post = entries.find((e) => e.path === path)?.post;
    if (!post) return;
    const title = titleOf(path, post);
    setSaid(`${title}: ${where}`);
    let saved = Promise.resolve();
    rearrange(el.current!, () => { saved = change(path, patch); }, ghost && { path, ghost });
    saved.catch((err: unknown) => {
      setSaid(`${title} was not moved.`);
      toast("error", `“${title}” was not moved`, `The file could not be saved. ${err instanceof Error ? err.message : String(err)}`);
    });
  };
  const toStatus = (path: string, post: Post, status: PostStatus, ghost?: HTMLElement) => {
    if (status !== post.status) move(path, { status }, STATUS_LABEL[status], ghost);
  };
  const toDate = (path: string, post: Post, date: string | null, ghost?: HTMLElement) => {
    if (date !== post.date) move(path, { date }, date ? fullDayLabel(dayOf(date)) : "No date", ghost);
  };

  const { dragging, onPointerDown } = useCardDrag((path, target, ghost) => {
    const post = entries.find((e) => e.path === path)?.post;
    if (!post) return false;
    const [kind, value] = target.split(":");
    const date = !value ? null : post.date && dayOf(post.date) === value ? post.date : atDay(post.date, value);
    if (kind === "status" ? value === post.status : date === post.date) return false;
    refocus.current = path;
    if (kind === "status") toStatus(path, post, value as PostStatus, ghost);
    else toDate(path, post, date, ghost);
    return true;
  });
  const dropProps = (target: string) => ({ "data-drop": target, "data-over": dragging?.over === target || undefined });

  const step = (path: string, post: Post, key: string): boolean => {
    if (view === "board") {
      const to = POST_STATUSES[POST_STATUSES.indexOf(post.status) + ({ ArrowLeft: -1, ArrowRight: 1 }[key] ?? NaN)];
      if (!to) return false;
      refocus.current = path;
      toStatus(path, post, to);
      return true;
    }
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
    if (!by || !post.date) return false;
    const day = shiftDay(dayOf(post.date), by);
    refocus.current = path;
    setMonth(day.slice(0, 7));
    toDate(path, post, atDay(post.date, day));
    return true;
  };

  const show = (next: View) => {
    flushSync(() => { setView(next); setTurned({ times: 0, by: 0 }); });
    localStorage.setItem(VIEW_KEY, next);
    if (next === "calendar") el.current?.querySelector("[data-today]")?.scrollIntoView?.({ block: "nearest" });
  };

  const card = ({ path, post }: Entry, on: "board" | "day") => (
    <Card
      key={path}
      path={path}
      post={post}
      on={on}
      lifted={dragging?.path === path}
      onOpen={() => {
        openPath(path).catch(() => toast("error", `“${titleOf(path, post)}” could not be opened`, "The file may have been moved or deleted."));
      }}
      onStatus={(status) => {
        if (status !== post.status) refocus.current = path;
        toStatus(path, post, status);
      }}
      onDate={(date) => {
        if (view === "calendar" && (!date || !post.date || dayOf(date) !== dayOf(post.date))) {
          refocus.current = path;
          if (date) setMonth(date.slice(0, 7));
        }
        toDate(path, post, date);
      }}
      onStep={(key) => step(path, post, key)}
      onPointerDown={(e) => onPointerDown(e, path)}
    />
  );

  if (!paths.length) {
    return (
      <div className="pb pb--empty">
        <p>No posts yet. A post is a file that ends in <code>.post.md</code>.</p>
        {onCreate && <Button variant="primary" icon="plus" onClick={() => onCreate({})}>New post</Button>}
      </div>
    );
  }

  return (
    <div className="pb" ref={el} data-dragging={dragging ? "" : undefined}>
      <div className="pb__bar">
        <div className="pb__switch" role="group" aria-label="View">
          {(["board", "calendar"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => show(v)}>
              {view === v && <motion.i className="pb__chosen" {...chosenMark(id)} />}
              <Icon name={v} size={14} />{v === "board" ? "Board" : "Calendar"}
            </button>
          ))}
        </div>
        {failed.length > 0 && (
          <p className="pb__failed">
            {failed.length === 1 ? `${titleOf(failed[0])} could not be read.` : `${failed.length} posts could not be read.`}
            <Button size="sm" variant="ghost" onClick={reload}>Try again</Button>
          </p>
        )}
        {onCreate && <Button icon="plus" onClick={() => onCreate({})}>New post</Button>}
      </div>

      {view === "board"
        ? <Board {...{ entries, loaded, card, dropProps, onCreate, older }} onOlder={() => setOlder(true)} />
        : <Month {...{ entries, loaded, card, dropProps, onCreate, month, setMonth, turned, turnTo, toToday }} />}

      <div className="visually-hidden" role="status">{said}</div>
    </div>
  );
}

interface ViewProps {
  entries: Entry[];
  loaded: boolean;
  card: (entry: Entry, on: "board" | "day") => JSX.Element;
  dropProps: (target: string) => object;
  onCreate: PostsBoardProps["onCreate"];
}

/** How many posts there are. It ticks when that changes, not when it opens. */
function Count({ of }: { of: number }) {
  const kept = useRef({ of, changes: 0 });
  if (kept.current.of !== of) kept.current = { of, changes: kept.current.changes + 1 };
  const { changes } = kept.current;
  return <span key={changes} className="pb-col__count" data-changed={changes || undefined}>{of}</span>;
}

function Board({ entries, loaded, card, dropProps, onCreate, older, onOlder }: ViewProps & { older: boolean; onOlder: () => void }) {
  return (
    <div className="pb-board">
      {POST_STATUSES.map((status) => {
        const posts = entries.filter((e) => e.post.status === status).sort(status === "posted" ? latestFirst : byDate);
        const shown = status === "posted" && !older ? posts.slice(0, RECENT) : posts;
        const label = STATUS_LABEL[status];
        return (
          <section key={status} className="pb-col" aria-label={label} {...dropProps(`status:${status}`)}>
            <header className="pb-col__head">
              <Icon name={STATUS_ICON[status]} size={14} />
              <h3>{label}</h3>
              {loaded && <Count of={posts.length} />}
              {onCreate && (
                <Button size="sm" variant="icon" icon="plus" aria-label={`New post in ${label}`} title={`New post in ${label}`} onClick={() => onCreate({ status })} />
              )}
            </header>
            {shown.map((e) => card(e, "board"))}
            {shown.length < posts.length && (
              <Button variant="ghost" size="sm" onClick={onOlder}>Show {posts.length - shown.length} older</Button>
            )}
          </section>
        );
      })}
    </div>
  );
}

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function Month({ entries, loaded, card, dropProps, onCreate, month, setMonth, turned, turnTo, toToday }: ViewProps & {
  month: string; setMonth: (month: string) => void; turned: { times: number; by: number };
  /** With a movement that shows which way it went. */
  turnTo: (month: string) => void;
  toToday: () => void;
}) {
  const today = todayIs();
  const days = monthDays(month);
  const [cursor, setCursor] = useState(today);
  const focusDay = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  // One stop for the Tab key in the whole grid, wherever it was last.
  const stop = cursor.slice(0, 7) === month ? cursor : `${month}-01`;

  useLayoutEffect(() => {
    if (!focusDay.current) return;
    focusDay.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${stop}"]`)?.focus();
  }, [stop]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const by = STEPS[e.key];
    const from = (e.target as HTMLElement).dataset.day;
    if (!by || !from || e.altKey) return;
    e.preventDefault();
    const to = shiftDay(from, by);
    focusDay.current = true;
    setCursor(to);
    setMonth(to.slice(0, 7));
  };

  const sorted = [...entries].sort(byDate);
  const undated = sorted.filter((e) => e.post.date === null)
    .sort((a, b) => Number(a.post.status === "posted") - Number(b.post.status === "posted"));

  return (
    <div className="pb-month">
      <section className="pb-tray" aria-label="Unscheduled" data-empty={undated.length === 0 || undefined} {...dropProps("day:")}>
        <h3>Unscheduled {loaded && <Count of={undated.length} />}</h3>
        {undated.length > 0
          ? <div className="pb-tray__cards">{undated.map((e) => card(e, "day"))}</div>
          : loaded && <p className="pb__quiet">Drop a post here to clear its date.</p>}
      </section>

      <div className="pb-cal">
        <div className="pb-cal__head">
          <h3 aria-live="polite">{monthLabel(month)}</h3>
          <Button size="sm" variant="ghost" onClick={toToday}>Today</Button>
          <Button size="sm" variant="icon" icon="chevron-left" aria-label="Previous month" onClick={() => turnTo(shiftMonth(month, -1))} />
          <Button size="sm" variant="icon" icon="chevron-right" aria-label="Next month" onClick={() => turnTo(shiftMonth(month, 1))} />
        </div>
        <div className="pb-cal__week" aria-hidden>
          {days.slice(0, 7).map((d) => <span key={d}>{weekdayLabel(d)}</span>)}
        </div>
        <div key={turned.times} className="pb-cal__grid" data-turned={turned.by || undefined} ref={grid} onKeyDown={onKeyDown}>
          {days.map((day) => (
            <section key={day} className="pb-day" aria-label={fullDayLabel(day)} data-out={day.slice(0, 7) !== month || undefined}
              data-today={day === today || undefined} {...dropProps(`day:${day}`)}>
              <header className="pb-day__head">
                <span className="pb-day__number">{Number(day.slice(8))}</span>
                <span className="pb-day__name">{dayLabel(day, today)}</span>
                {onCreate && (
                  <button type="button" className="pb-day__new" data-day={day} tabIndex={day === stop ? 0 : -1}
                    aria-label={`New post on ${fullDayLabel(day)}`} title="New post" onClick={() => onCreate({ date: atDay(null, day) })}>
                    <Icon name="plus" size={14} />
                  </button>
                )}
              </header>
              {sorted.filter((e) => e.post.date !== null && dayOf(e.post.date) === day).map((e) => card(e, "day"))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
