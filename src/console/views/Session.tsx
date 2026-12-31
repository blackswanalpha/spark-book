/* ============================================================
   sparkBook · src/console/views/Session.tsx
   One conversation from close by: where it stands, what was asked, what
   came of it. The history knows some of that, so it is on screen while the
   conversation itself is still read.
   ============================================================ */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { openUrl, stat } from "@bridge/commands";
import type { Prompt, SessionDetail, TouchedFile } from "@bridge/console";
import { basename } from "@store/documents";
import { useThreads } from "@store/threads";
import { Button } from "@ui/Button";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { openPath } from "@shell/openDocument";
import { useShortPath } from "@shell/projects/homeDir";
import { inside, plural, span, useNow } from "@studio/director/words";
import { useLive, useSession, useSessions } from "../data";
import { ask, handTo } from "../launch";
import { FOCUS_EVENT, type Opened } from "../layout";
import { dollars, entriesOf, moment, roughly, standing, wayOn, when, type Entry } from "../model";
import { Empty, Row, Rows, Section, Trouble } from "../parts";
import { attempt, copy, copyCommand, once, resume } from "./history/acts";
import { goBack } from "./history/place";
import { agentName } from "./now/standing";
import "./Session.css";

export function Session({ root, opened }: { root: string; opened: Opened }) {
  const sessions = useSessions(root);
  const live = useLive(root);
  const threads = useThreads((s) => s.threads);
  const now = useNow(60_000);
  const box = useRef<HTMLDivElement>(null);
  const card = sessions.data?.find((c) => c.agent === opened.agent && c.id === opened.id);
  const entry = useMemo(() => (card ? entriesOf([card], live.data ?? [], threads)[0] : null), [card, live.data, threads]);
  const main = entry && wayOn(entry);

  // The row that opened it is gone, and the keyboard was there.
  useLayoutEffect(() => {
    const focus = () => box.current?.focus({ preventScroll: true });
    if (!document.activeElement || document.activeElement === document.body) focus();
    window.addEventListener(FOCUS_EVENT, focus);
    return () => window.removeEventListener(FOCUS_EVENT, focus);
  }, []);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // A menu hangs on the page and not in here, and has an Escape of its own.
    if (e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "Escape") goBack();
    else if (e.key === "Enter" && e.target === e.currentTarget && entry && main && !e.repeat) {
      void resume(entry, e.ctrlKey || e.metaKey ? "fork" : main.way);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="sess console__scroll" ref={box} tabIndex={-1} role="region" aria-label={card?.title ?? "Conversation"} onKeyDown={onKey}>
      <header className="sess__bar">
        <button type="button" className="sess__back" title="Back (Esc)" onClick={goBack}><Icon name="arrow-left" size={14} />Back</button>
        {entry && main && <Button variant="primary" title={main.way === "fork" ? "It is open outside sparkBook. Go on here in a copy (Enter)" : `${main.label} (Enter)`} onClick={() => void resume(entry, main.way)}>{main.label}</Button>}
      </header>
      {sessions.error && <Trouble what="The history could not be read." error={sessions.error} again={sessions.again} />}
      {entry
        ? <Conversation root={root} entry={entry} now={now} />
        : sessions.data
          ? <Empty>This conversation is not in the history of this project. Its transcript may have been deleted since.</Empty>
          : !sessions.error && <Empty>Reading the history…</Empty>}
    </div>
  );
}

function Conversation({ root, entry, now }: { root: string; entry: Entry; now: number }) {
  const read = useSession(entry);
  // One that goes on is another question with every answer it gets. What was
  // known stays until then.
  const last = useRef<SessionDetail | null>(null);
  if (read.data) last.current = read.data;
  const detail = read.data ?? last.current;

  const short = useShortPath();
  const { agent } = entry;
  const other = agent === "claude" ? "codex" : "claude";
  const stand = standing(entry);
  const main = wayOn(entry);
  const recap = detail?.recaps.length ? detail.recaps.reduce((a, b) => (b.at >= a.at ? b : a)) : entry.recap ? { at: null, text: entry.recap } : null;
  const pulls = detail?.pulls.length ? detail.pulls : entry.pulls;

  return (
    <>
      <div className="sess__head" data-tone={stand?.tone}>
        <h2>{entry.title}</h2>
        <p className="sess__about">
          {stand && <span className="sess__stand">{stand.says}</span>}
          <span>{agentName(agent)}</span>
          {entry.thread && <span><Icon name="agents" size={12} />Studio</span>}
          {entry.branch && <span><Icon name="git-branch" size={12} /><bdi>{entry.branch}</bdi></span>}
          <span>{when(entry.started, entry.updated, now)}</span>
          {entry.cwd !== root && <span><Icon name="folder" size={12} /><bdi>{short(inside(entry.cwd, root))}</bdi></span>}
        </p>
        <div className="sess__acts">
          {main.way !== "fork" && <Button title="Go on in a copy (Ctrl+Enter)" onClick={() => void resume(entry, "fork")}>Fork</Button>}
          <Button disabled={!detail} onClick={() => detail && void once("hand", () => handTo(entry, detail, other))}>
            {`Hand to ${agentName(other)}`}
          </Button>
          <Button onClick={() => void copyCommand(entry)}>Copy command</Button>
        </div>
      </div>

      {recap && (
        <Section title="Where it stands" action={recap.at !== null && <time className="sess__time">{moment(recap.at, now)}</time>}>
          <p className="sess__recap">{recap.text}</p>
        </Section>
      )}
      <Facts entry={entry} detail={detail} />
      {!detail && !read.error && <p className="sess__note" role="status">Reading the conversation…</p>}
      {read.error && <Trouble what="The conversation could not be read." error={read.error} again={read.again} />}
      {detail?.truncated && <p className="sess__note">This conversation is longer than what was read, so some of it is missing here.</p>}

      {detail && detail.prompts.length > 0 && <Asked prompts={detail.prompts} entry={entry} now={now} />}
      {detail && detail.files.length > 0 && <Files files={detail.files} root={root} />}
      {detail && detail.links.length > 0 && (
        <Section title="Pages it published" count={detail.links.length}>
          <Rows label="Pages it published">
            {detail.links.map((l) => (
              <Row key={l.url} lead={<Icon name="mode-html" size={14} />} title={l.title ?? bare(l.url)} about={l.title && <span>{bare(l.url)}</span>} openLabel="Open in the browser" onOpen={() => void visit(l.url)} buttons={0} />
            ))}
          </Rows>
        </Section>
      )}
      {pulls.length > 0 && (
        <Section title="Pull requests" count={pulls.length}>
          <Rows label="Pull requests">
            {pulls.map((p) => (
              <Row key={p.url} lead={<Icon name="git-pull-request" size={14} />} title={`#${p.number}`} aside={p.repo} openLabel="Open in the browser" onOpen={() => void visit(p.url)} buttons={0} />
            ))}
          </Rows>
        </Section>
      )}
    </>
  );
}

const bare = (url: string) => url.replace(/^https?:\/\//, "");
const visit = (url: string) => attempt("Could not open the page", () => openUrl(url));

/** What is known in numbers. What is not known is left out. */
function Facts({ entry, detail }: { entry: Entry; detail: SessionDetail | null }) {
  const prompts = detail && !detail.truncated ? detail.prompts.length : entry.prompts;
  const cost = detail?.cost ?? entry.cost;
  const tokens = detail?.tokens;
  const facts: ReactNode[] = [
    detail && detail.worked > 0 && `Worked ${span(detail.worked)}`,
    prompts && plural(prompts, "prompt"),
    detail && detail.commands > 0 && plural(detail.commands, "command"),
    cost !== null && cost !== undefined && dollars(cost),
    tokens && <span title={`${tokens.input.toLocaleString()} read, ${tokens.output.toLocaleString()} written, ${tokens.cached.toLocaleString()} from the cache`}>{roughly(tokens.input + tokens.output)} tokens</span>,
    ...(detail?.models ?? []),
  ].filter(Boolean);
  return facts.length ? <ul className="sess__facts" aria-label="In numbers">{facts.map((f, i) => <li key={i}>{f}</li>)}</ul> : null;
}

/** The first ones say what it was about and the last ones where it got to. */
const FIRST = 2;
const LAST = 8;

function Asked({ prompts, entry, now }: { prompts: Prompt[]; entry: Entry; now: number }) {
  const [all, setAll] = useState(false);
  const between = prompts.length - FIRST - LAST;
  const folds = between > 1;
  const rest = folds && !all ? prompts.length - LAST : FIRST;
  // A day is named where it begins, as the list is drawn.
  const one = (i: number, before: number) => <Question key={`${i} ${prompts[i].at}`} text={prompts[i].text} at={moment(prompts[i].at, now, prompts[before]?.at)} entry={entry} />;
  return (
    <Section title="What was asked" count={prompts.length}>
      <ol className="sess__asked">
        {prompts.slice(0, FIRST).map((_, i) => one(i, i - 1))}
        {folds && (
          <li className="sess__fold" key="fold">
            <button type="button" className="console__link" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show the ${between} in between`}
            </button>
          </li>
        )}
        {prompts.slice(rest).map((_, i) => one(rest + i, i ? rest + i - 1 : FIRST - 1))}
      </ol>
    </Section>
  );
}

/** More than three lines at any width of the console. Pasted logs are long,
    and laying out what is cut away takes as long as laying out all of it. */
const LONG = 600;

function Question({ text, at, entry }: { text: string; at: string; entry: Entry }) {
  const words = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(text.length > LONG);
  // Told by the browser once it is laid out, which for those out of sight is
  // when they come into it.
  useEffect(() => {
    const el = words.current;
    if (!el || open || text.length > LONG || typeof ResizeObserver === "undefined") return;
    const eye = new ResizeObserver(() => setCut(el.scrollHeight > el.clientHeight + 1));
    eye.observe(el);
    return () => eye.disconnect();
  }, [open, text]);
  return (
    <li className="sess__q">
      <time className="sess__time">{at}</time>
      <p ref={words} data-cut={!open || undefined}>{open ? text : text.slice(0, LONG)}</p>
      {cut && <button type="button" className="console__link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Read on"}</button>}
      <span className="sess__qacts">
        <button type="button" className="console__btn" aria-label="Copy" title="Copy" onClick={() => void copy(text, "the prompt")}><Icon name="copy" size={14} /></button>
        <button
          type="button" className="console__btn" aria-label="Ask again" title={`Ask again, in a new session of ${agentName(entry.agent)}`}
          onClick={() => void once("ask", () => ask(entry.agent, text, { cwd: entry.cwd }))}
        >
          <Icon name="refresh" size={14} />
        </button>
      </span>
    </li>
  );
}

const SOME_FILES = 12;

function Files({ files, root }: { files: TouchedFile[]; root: string }) {
  const [all, setAll] = useState(false);
  const short = useShortPath();
  const shown = all ? files : files.slice(0, SOME_FILES);
  const gone = useGone(shown);
  return (
    <Section title="Files changed" count={files.length}>
      <Rows label="Files changed">
        {shown.map(({ path, edits }) => {
          const name = basename(path);
          const folder = short(inside(path, root)).slice(0, -name.length - 1);
          return (
            <Row
              key={path}
              lead={<FileIcon name={name} size={14} />}
              title={<>{name}{folder && <small className="sess__folder"><bdi>{folder}</bdi></small>}</>}
              aside={gone.has(path) ? "Gone" : plural(edits, "edit")}
              tone={gone.has(path) ? "quiet" : undefined}
              openLabel={path}
              onOpen={() => void attempt(`Could not open ${name}`, () => openPath(path))}
              buttons={0}
            />
          );
        })}
      </Rows>
      {files.length > SOME_FILES && (
        <button type="button" className="console__link sess__all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${files.length}`}
        </button>
      )}
    </Section>
  );
}

/** Which of them are not there any more. One that cannot be looked at is not gone. */
function useGone(files: TouchedFile[]): ReadonlySet<string> {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const paths = files.map((f) => f.path).join("\n");
  useEffect(() => {
    let left = false;
    void Promise.all(paths.split("\n").map((path) => stat(path).then(
      (s) => (s.isFile || s.isDir ? null : path),
      (e: { kind?: string } | null) => (e?.kind === "NotFound" ? path : null),
    ))).then((all) => { if (!left) setGone(new Set(all.filter((p): p is string => p !== null))); });
    return () => { left = true; };
  }, [paths]);
  return gone;
}
