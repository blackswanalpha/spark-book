/* ============================================================
   sparkBook · src/console/views/Changes.tsx
   How the repositories of the project stand, and what happened to them.
   ============================================================ */
import { useEffect } from "react";
import type { Repo } from "@bridge/console";
import { useNow } from "@studio/director/words";
import { Icon } from "@ui/Icon";
import { useCommits, useLive, useRepos, useSessions } from "../data";
import { FOCUS_EVENT } from "../layout";
import { Empty, Trouble } from "../parts";
import { openPage } from "./artifacts/does";
import { useScrolled } from "./artifacts/place";
import { useReading } from "./artifacts/reading";
import { Commits } from "./changes/Commits";
import { Files } from "./changes/Files";
import { Pulls } from "./changes/Pulls";
import { knownPulls, standing } from "./changes/words";
import { Worktrees } from "./changes/Worktrees";
import "./Changes.css";

export function Changes({ root }: { root: string }) {
  const repos = useRepos(root);
  const commits = useCommits(repos.data);
  const sessions = useSessions(root);
  const live = useLive(root);
  // Only what Artifacts has read already. Nothing is read for this view.
  const { found } = useReading(sessions.data, 0, false);
  const now = useNow(30_000);
  const scroll = useScrolled(`changes ${root}`);
  useEffect(() => {
    // There is no field here, so the first row takes the keyboard.
    const focus = () => (scroll.current?.querySelector<HTMLElement>("[data-row]") ?? scroll.current)?.focus();
    window.addEventListener(FOCUS_EVENT, focus);
    return () => window.removeEventListener(FOCUS_EVENT, focus);
  }, [scroll]);
  const cards = sessions.data ?? [];
  const several = (repos.data?.length ?? 0) > 1;
  return (
    <div className="console__scroll chg" ref={scroll} tabIndex={-1}>
      {repos.error && <Trouble what="The repositories could not be read." error={repos.error} again={repos.again} />}
      {!repos.data && !repos.error && <Empty>Asking git how things stand…</Empty>}
      {repos.data?.length === 0 && <Empty>This folder is in no git repository, so there are no changes to show.</Empty>}
      {repos.data?.map((r) => (
        <section key={r.root} className="chg__repo" aria-label={r.name}>
          <Head repo={r} named={several} />
          <Files repo={r} />
          <Worktrees repo={r} cards={cards} />
          {/* A single one gets those of a fork's parent as well. */}
          <Pulls repo={r} known={several && !r.web ? [] : knownPulls(cards, found, several ? r.web : null)} now={now} />
        </section>
      ))}
      {commits.error && <Trouble what="The commits could not be read." error={commits.error} again={commits.again} />}
      {commits.data && <div className="chg__repo"><Commits commits={commits.data} repos={repos.data ?? []} cards={cards} live={live.data ?? []} now={now} /></div>}
    </div>
  );
}

function Head({ repo, named }: { repo: Repo; named: boolean }) {
  const { web, branch, name } = repo;
  return (
    <header className="chg__head">
      <div>
        {named && <h2>{name}</h2>}
        {branch && <p className="chg__branch" title={branch}><Icon name="git-branch" size={14} /><span className="visually-hidden">Branch </span><span>{branch}</span></p>}
        <p className="chg__stand">{standing(repo)}</p>
      </div>
      {web && (
        <button type="button" className="console__btn" aria-label={`Open the page of ${name}`} title={web} onClick={() => openPage(web)}>
          <Icon name="external" size={14} />
        </button>
      )}
    </header>
  );
}
