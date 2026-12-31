/* ============================================================
   sparkBook · src/console/views/Now.tsx
   What runs, what waits for the user and what to do next. A part is only
   there when it has something in it, but for the field that starts an agent.
   ============================================================ */
import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import type { LiveAgent, Repo, SessionCard } from "@bridge/console";
import { isUnder } from "@store/explorer";
import { useThreads } from "@store/threads";
import { detectTasks } from "@shell/project/tasks";
import { sortTasks } from "@shell/home/contents";
import { showThread } from "@studio/mode";
import { age, plural, span, useNow } from "@studio/director/words";
import { Icon } from "@ui/Icon";
import { useActivity, useLive, useRepos, useSessions, useShells } from "../data";
import { goToTerminal } from "../launch";
import { focusConsole, useConsole, type View } from "../layout";
import { keyOf } from "../model";
import { Empty, Row, Rows, Section, Trouble, type Act } from "../parts";
import { useHeld, usePointerHold } from "../useHeld";
import { usePolled } from "../usePolled";
import { useScrolled } from "./artifacts/place";
import { resume } from "./history/acts";
import { Activity } from "./now/Activity";
import { Ask } from "./now/Ask";
import { useKeptFocus } from "./now/keepFocus";
import { agentName, standing, type Thing } from "./now/standing";
import { Tasks } from "./now/Tasks";
import { Terminals, goToTab, useTabs } from "./now/Terminals";
import "./Now.css";

const READY = 3;
const REPOS = 6;
/** The parts are drawn together, or each one that is read moves those below
    it. Longer than this nothing waits for the slowest. */
const TOGETHER = 400;

const { show, look } = useConsole.getState();
/** The button that was pressed goes away with this view. */
const goTo = (view: View) => { show(view); focusConsole(); };

export function Now({ root }: { root: string }) {
  const scroll = useScrolled(`now ${root}`);
  useKeptFocus(scroll);
  const sessions = useSessions(root);
  const live = useLive(root);
  const repos = useRepos(root);
  const activity = useActivity(root);
  const shells = useShells();
  const tasks = usePolled(`tasks ${root}`, async () => sortTasks(await detectTasks(root)), 30_000);
  const threads = useThreads((s) => s.threads);
  const tabs = useTabs();

  const cards = sessions.data ?? NONE;
  const agents = live.data ?? NONE;
  const stands = useMemo(() => standing({ root, cards, live: agents, threads, tabs }), [root, cards, agents, threads, tabs]);
  // What comes and goes here moves all that is below it.
  const pointing = usePointerHold();
  const { needs, working, ready } = useHeld(stands, pointing.held);

  const runs = needs.length + working.length > 0;
  const tick = useNow(60_000, runs);
  const now = runs ? tick : Date.now();
  // The clock stands while nothing runs. Whoever comes back sees true ages.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { window.addEventListener("focus", redraw); return () => window.removeEventListener("focus", redraw); }, []);

  const asked = [sessions, live, repos, activity, tasks];
  const answered = asked.every((a) => a.data !== null || a.error !== null);
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), TOGETHER); return () => clearTimeout(t); }, []);

  const failed = [
    { what: "the sessions", of: sessions }, { what: "what runs", of: live }, { what: "the repository", of: repos },
    { what: "the activity", of: activity }, ...(tabs.length ? [{ what: "the terminals", of: shells }] : []),
  ].filter((f) => f.of.error !== null);

  // Until it is known what runs, every session looks free to go on with.
  // Where that cannot be read, goOn still asks before it starts one.
  const again = live.data || live.error ? ready.slice(0, READY) : [];
  const inRepo = (repos.data ?? []).some((r) => isUnder(root, r.root));
  const empty = ![needs, working, again, tabs, tasks.data ?? [], repos.data ?? [], activity.data ?? []].some((l) => l.length) && !failed.length;

  return (
    <>
      <Ask root={root} inRepo={inRepo} />
      <div className="console__scroll cnow" ref={scroll} {...pointing.on}>
        {(answered || late) && (
          <>
            {failed.length > 0 && (
              <Trouble
                what={`Could not read ${failed.map((f) => f.what).join(", ").replace(/, ([^,]*)$/, " and $1")}.`}
                error={failed[0].of.error ?? ""}
                again={() => failed.forEach((f) => f.of.again())}
              />
            )}
            {needs.length > 0 && (
              <Section title="Needs you" count={needs.length}>
                <Rows>
                  {needs.map((t) => (
                    <Row
                      key={t.key} thing={t.key} title={t.title} openLabel={hint(t)} acts={lookAt(t.card)} buttons={1}
                      onOpen={() => open(t)} {...reason(t)}
                      aside={t.since !== null && age(t.since, now)}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {working.length > 0 && (
              <Section title="Working" count={working.length}>
                <Rows>
                  {working.map((t) => (
                    <Row
                      key={t.key} thing={t.key} title={t.title} openLabel={hint(t)} acts={lookAt(t.card)} buttons={1}
                      onOpen={() => open(t)}
                      tone="busy" lead={<i className="cnow__works" />}
                      aside={t.since !== null && <Lasts since={t.since} />}
                      about={<><span className="cnow__who">{who(t)}</span><Branch name={t.card?.branch} /></>}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {again.length > 0 && (
              <Section title="Pick up again" action={<button type="button" className="console__link" onClick={() => goTo("history")}>All sessions</button>}>
                <Rows>
                  {again.map((c) => (
                    <Row
                      key={keyOf(c)} thing={keyOf(c)} title={c.title} aside={age(c.updated, now)}
                      note={c.recap ?? (c.lastPrompt && c.lastPrompt !== c.title && `“${c.lastPrompt}”`)}
                      openLabel={`${c.title}\nResume with ${agentName(c.agent)} in a terminal`}
                      onOpen={() => void resume(c, "resume")}
                      acts={[...lookAt(c), { id: "fork", label: "Fork", icon: "git-fork", run: () => void resume(c, "fork") }]}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {tabs.length > 0 && <Terminals tabs={tabs} shells={shells.data ?? NONE} live={agents} cards={cards} />}
            {tasks.data && tasks.data.length > 0 && <Tasks root={root} tasks={tasks.data} />}
            {repos.data && repos.data.length > 0 && <Repositories repos={repos.data} />}
            {activity.data && <Activity counts={activity.data} now={now} />}
            {answered && empty && <Empty>Agents at work, questions they have for you, terminals and tasks of this project will show up here.</Empty>}
          </>
        )}
      </div>
    </>
  );
}

const NONE: never[] = [];

/** How long it has been at it. The only thing here that counts seconds. */
function Lasts({ since }: { since: number }) {
  return <>{span(useNow(1000) - since)}</>;
}

const Branch = ({ name }: { name: string | null | undefined }) =>
  name ? <span className="cnow__branch"><Icon name="git-branch" size={11} /><span>{name}</span></span> : null;

/* ---------- What a thing says and does ---------- */

const lookAt = (card: SessionCard | null): Act[] =>
  card ? [{ id: "look", label: "Look", icon: "eye", run: () => look({ agent: card.agent, id: card.id }) }] : [];

/** The agent, and where it is when not in a terminal of ours. */
function who(t: Thing): string {
  if (t.kind === "thread") return `${agentName(t.thread.agent)} in the Studio`;
  return t.live ? `${agentName(t.live.agent)}${t.live.terminal ? "" : " in another terminal"}` : "";
}

const showAgent = (a: LiveAgent) => { if (!a.terminal || !goToTerminal(a.terminal)) look({ agent: a.agent, id: a.session }); };

function open(t: Thing) {
  if (t.kind === "thread") showThread(t.thread.id);
  else if (t.kind === "bell") goToTab(t.tab);
  else showAgent(t.live);
}

function hint(t: Thing): string {
  const does = t.kind === "thread" ? "Open the thread in the Studio"
    : t.kind === "agent" && !t.live.terminal ? "Runs outside sparkBook. Look at the session" : "Go to the terminal";
  return `${t.title}\n${does}`;
}

/** Why it needs the user, in the words, the mark and the colour. */
function reason(t: Thing): { lead: ReactNode; about: ReactNode; tone: "attention" | "failed" } {
  const say = (icon: string, why: string, tone: "attention" | "failed" = "attention") => ({
    lead: <Icon name={icon} size={15} />, about: <><b className="cnow__why">{why}</b><Branch name={t.card?.branch} /></>, tone,
  });
  if (t.kind === "bell") return say("bell", t.live ? `${agentName(t.live.agent)} is done and rang` : "Rang the bell");
  if (t.kind === "agent") return say("question", `${agentName(t.live.agent)} waits ${t.live.terminal ? "for your answer" : "in another terminal"}`);
  const name = agentName(t.thread.agent);
  if (t.thread.stand === "waiting") return say("question", `${name} waits for your answer`);
  if (t.thread.stand === "failed") return say("warning-circle", `${name} failed`, "failed");
  if (t.thread.stand === "stopped") return say("stop", `${name} has stopped`);
  return say("check", `${name} is done`);
}

/* ---------- Repositories ---------- */

function Repositories({ repos }: { repos: readonly Repo[] }) {
  const one = repos.length === 1;
  return (
    <Section
      title={one ? "Repository" : "Repositories"}
      count={one ? undefined : repos.length}
      action={repos.length > REPOS && <button type="button" className="console__link" onClick={() => goTo("changes")}>All repositories</button>}
    >
      <Rows>
        {repos.slice(0, REPOS).map((r) => {
          const branch = r.branch ?? "No branch checked out";
          return (
            <Row
              key={r.root} thing={`repo ${r.root}`} lead={<Icon name="git-branch" size={15} />}
              title={one ? branch : r.name}
              aside={r.total ? `${plural(r.total, "file")} changed` : "No changes"}
              about={<>{!one && <Branch name={branch} />}<span>{sync(r)}</span></>}
              openLabel={`${r.name}, ${branch}\nSee what changed`}
              onOpen={() => goTo("changes")}
            />
          );
        })}
      </Rows>
    </Section>
  );
}

/** Behind is as the last fetch left it, so it never says all is up to date. */
function sync({ branch, upstream, ahead, behind }: Repo): string {
  if (!upstream) return branch ? "No remote branch" : "";
  const push = ahead ? `${plural(ahead, "commit")} to push` : "";
  if (!behind) return push || "Nothing to push";
  return push ? `${push}, ${behind} to pull` : `${plural(behind, "commit")} to pull`;
}
