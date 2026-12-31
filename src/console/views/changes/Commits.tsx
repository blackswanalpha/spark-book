/* sparkBook · src/console/views/changes/Commits.tsx · the latest commits of the project, by day. */
import { useRef, useState } from "react";
import type { Commit, LiveAgent, Repo, SessionCard } from "@bridge/console";
import { Icon } from "@ui/Icon";
import { useConsole } from "../../layout";
import { byDay } from "../../model";
import { Row, Section, onRowsKey, type Act } from "../../parts";
import { onlyAtWork } from "../artifacts/atWork";
import { copy, openPage } from "../artifacts/does";

/** Shown at once, and so many more with each click. */
const PAGE = 30;

export function Commits({ commits, repos, cards, live, now }: { commits: readonly Commit[]; repos: readonly Repo[]; cards: readonly SessionCard[]; live: readonly LiveAgent[]; now: number }) {
  const [upTo, setUpTo] = useState(PAGE);
  const list = useRef<HTMLDivElement>(null);
  const authors = new Set(commits.map((c) => c.author)).size;
  const more = () => {
    setUpTo(upTo + PAGE);
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>("[data-row]")[upTo]?.focus());
  };
  return (
    <Section title="Commits">
      <div ref={list} onKeyDown={(e) => { if (e.currentTarget.contains(e.target as Node)) onRowsKey(e); }}>
        {commits.length === 0 && <p className="chg__none">There are none yet.</p>}
        {byDay(commits.slice(0, upTo), (c) => c.at, now).map(({ day, items }) => (
          <div key={day} className="chg__day">
            <h4>{day}</h4>
            <ul className="crows" aria-label={`Commits, ${day}`}>
              {items.map((c) => {
                const repo = repos.find((r) => r.root === c.repo);
                return (
                  <CommitRow
                    key={`${c.repo} ${c.hash}`} commit={c} web={repo?.web ?? null} session={onlyAtWork(cards, live, c.at)}
                    repo={repos.length > 1 ? repo?.name : undefined} author={authors > 1 ? c.author : undefined}
                  />
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {commits.length > upTo && <button type="button" className="console__link chg__more" onClick={more}>Show {Math.min(PAGE, commits.length - upTo)} more</button>}
    </Section>
  );
}

function CommitRow({ commit: { hash, subject, refs }, web, session, repo, author }: { commit: Commit; web: string | null; session: SessionCard | null; repo?: string; author?: string }) {
  const copyHash = () => void copy("hash", hash);
  const acts: Act[] = [
    ...(session ? [{ id: "session", label: "Open the session", icon: "agents", run: () => useConsole.getState().look({ agent: session.agent, id: session.id }) }] : []),
    { id: "copy", label: "Copy the hash", icon: "copy", run: copyHash },
  ];
  return (
    <Row
      lead={<Icon name="git-commit" size={16} />} thing={hash} title={subject} aside={<code>{hash.slice(0, 7)}</code>} acts={acts}
      about={(repo || author || refs.length > 0) && <>{repo && <span>{repo}</span>}{author && <span>{author}</span>}{refs.map((r) => <span key={r} className="chg__ref">{r}</span>)}</>}
      note={session && <span className="chg__during">during {session.title}</span>}
      onOpen={web ? () => openPage(`${web}/commit/${hash}`) : copyHash} openLabel={web ? "Open the commit's page" : "Copy the hash"}
    />
  );
}
