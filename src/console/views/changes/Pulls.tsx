/* sparkBook · src/console/views/changes/Pulls.tsx
   Pull requests: those that sessions made, and once the user asks, how
   they stand on GitHub. */
import type { Pull, Repo } from "@bridge/console";
import { Icon } from "@ui/Icon";
import { useConsole } from "../../layout";
import { copy, openPage } from "../../does";
import { FirstRows, Row, Section } from "../../parts";
import { UNASKED, usePullChecks } from "./usePullChecks";
import { CHECKS, STATES, checked, type KnownPull } from "./words";

/** Shown at once. A long history has hundreds. */
const FIRST = 8;

const mark = <Icon name="git-pull-request" size={16} />;
const copyOf = (url: string) => ({ id: "copy", label: "Copy the address", icon: "link", run: () => void copy(url, "the address") });

export function Pulls({ repo, known, now }: { repo: Repo; known: readonly KnownPull[]; now: number }) {
  const { pulls, at, busy, error } = usePullChecks((s) => s.repos[repo.root]) ?? UNASKED;
  // gh speaks with GitHub only. A company can have one at any address.
  const github = repo.web !== null && !/\/\/(gitlab\.com|bitbucket\.org|codeberg\.org)\//.test(repo.web);
  if (!github && !known.length) return null;
  const check = () => void usePullChecks.getState().check(repo.root);
  // One in another repository is not in the answer.
  const rest = pulls ? known.filter((k) => !pulls.some((p) => p.url === k.url)) : known;
  const count = (pulls?.length ?? 0) + rest.length;
  return (
    <Section
      title="Pull requests" count={count || undefined}
      action={github && (
        <>
          <span className="chg__checked" role="status">{pulls && !busy && checked(at, now)}</span>
          {/* It stays while it is asked, or the keyboard would lose it. */}
          <button type="button" className="console__link" title="Asks GitHub, with your own gh" aria-disabled={busy} onClick={check}>{busy ? "Checking…" : pulls ? "Check again" : "Check pull requests"}</button>
        </>
      )}
    >
      {error && !busy && (
        <div className="console__trouble" role="status">
          <Icon name="alert" size={14} />
          <p>{pulls ? "The last check failed, so this is from before." : "The pull requests could not be checked."} <span>{error}</span></p>
        </div>
      )}
      {count > 0 ? (
        <FirstRows label="Pull requests" most={FIRST}>
          {[
            ...(pulls ?? []).map((p) => <Asked key={p.url} pull={p} />),
            ...rest.map((k) => <Known key={k.url} pull={k} elsewhere={!repo.web?.endsWith(`/${k.repo}`)} />),
          ]}
        </FirstRows>
      ) : <p className="chg__none">{pulls ? "There are none." : "No session here opened one."}</p>}
    </Section>
  );
}

function Asked({ pull: { title, url, number, state, checks, branch } }: { pull: Pull }) {
  // A failed check of a pull request that is closed is of no interest any more.
  const run = state === "open" || state === "draft" ? checks : "none";
  return (
    <Row
      lead={mark} thing={url} title={title} aside={`#${number}`} onOpen={() => openPage(url)} openLabel={url} acts={[copyOf(url)]} tone={state === "closed" ? "quiet" : undefined}
      about={<><span className="chg__state">{STATES[state]}</span>{CHECKS[run] && <span className="chg__state" data-checks={run}>{CHECKS[run]}</span>}<span>{branch}</span></>}
    />
  );
}

function Known({ pull: { number, url, repo, session }, elsewhere }: { pull: KnownPull; elsewhere: boolean }) {
  const look = () => useConsole.getState().look({ agent: session.agent, id: session.id });
  return (
    <Row
      lead={mark} thing={url} title={`Pull request #${number}`} about={<>{elsewhere && <span>{repo}</span>}<span>by {session.title}</span></>} onOpen={() => openPage(url)} openLabel={url}
      acts={[{ id: "session", label: "Open the session", icon: "agents", run: look }, copyOf(url)]}
    />
  );
}
