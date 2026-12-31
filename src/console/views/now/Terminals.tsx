/* ============================================================
   sparkBook · src/console/views/now/Terminals.tsx
   The tabs of the project in front, and what runs in each.
   ============================================================ */
import { useMemo, useState } from "react";
import { hostErrorMessage } from "@bridge/checkpoint";
import { ptyUse, type LiveAgent, type SessionCard, type ShellUse } from "@bridge/console";
import { isUnused, useTerminal } from "@store/terminal";
import { Icon } from "@ui/Icon";
import { newShell } from "@shell/agents";
import { goToTerminal } from "../../launch";
import { makeWay } from "../../layout";
import { Row, Rows, Section } from "../../parts";
import { firstTabs, tabsIn, topicOf, shellOf, type Tab } from "./standing";

const MOST = 6;

/** The tabs in front, new only when something about them changed: a program
    can give its tab another title many times a second. */
export function useTabs(): Tab[] {
  const text = useTerminal((s) => JSON.stringify(tabsIn(s)));
  return useMemo(() => JSON.parse(text) as Tab[], [text]);
}

/** The ids of the tabs in which nothing was ever done. */
function useUnused(shells: readonly ShellUse[]): ReadonlySet<string> {
  const ids = useTerminal((s) => s.sessions.filter((x) => isUnused(s, x, shells)).map((x) => x.id).join(" "));
  return useMemo(() => new Set(ids ? ids.split(" ") : []), [ids]);
}

export function goToTab(tab: Tab) {
  if (tab.host && goToTerminal(tab.host)) return;
  // One whose shell has ended, or has not started yet.
  const { open, setActiveSession } = useTerminal.getState();
  open();
  setActiveSession(tab.id);
  makeWay();
}

/** Closes the tabs in which nothing was ever done. The host is asked again,
    since something may have been typed after the button was drawn. */
export async function closeUnused(): Promise<void> {
  const { project } = useTerminal.getState();
  try {
    const shells = await ptyUse();
    const now = useTerminal.getState();
    if (now.project !== project) return;
    for (const s of now.sessions) if (isUnused(now, s, shells)) now.closeSession(s.id);
  } catch (e) {
    window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: "Could not close the terminals", body: hostErrorMessage(e) } }));
  }
}

function stateOf(tab: Tab, shells: readonly ShellUse[], unused: ReadonlySet<string>): string | null {
  if (tab.end) return tab.end === "exited" ? "Ended" : "Did not start";
  const use = shellOf(tab, shells);
  if (use?.busy) return use.program ?? "Running";
  return unused.has(tab.id) ? "Unused" : null;
}

export function Terminals({ tabs, shells, live, cards }: {
  tabs: readonly Tab[]; shells: readonly ShellUse[]; live: readonly LiveAgent[]; cards: readonly SessionCard[];
}) {
  const [all, setAll] = useState(false);
  const unused = useUnused(shells);
  const shown = all ? tabs : firstTabs(tabs, unused, MOST);
  return (
    <Section
      title="Terminals"
      count={tabs.length}
      action={(
        <>
          {unused.size > 1 && (
            <button type="button" className="console__link" title="Nothing was typed into them" onClick={() => void closeUnused()}>
              Close {unused.size} unused
            </button>
          )}
          <button type="button" className="console__btn" aria-label="New terminal" title="New terminal" onClick={() => { newShell(); makeWay(); }}>
            <Icon name="plus" size={14} />
          </button>
        </>
      )}
    >
      <Rows>
        {shown.map((tab) => {
          const state = stateOf(tab, shells, unused);
          const busy = shellOf(tab, shells)?.busy === true;
          const topic = topicOf(tab, live, cards);
          return (
            <Row
              key={tab.id}
              thing={`tab ${tab.id}`}
              title={topic ? <span className="cnow__tab"><span>{tab.name}</span><span>{topic}</span></span> : tab.name}
              aside={state}
              tone={busy ? "busy" : tab.end === "failed" ? "failed" : state ? "quiet" : undefined}
              openLabel={`${topic ?? tab.name}\nGo to the terminal`}
              onOpen={() => goToTab(tab)}
            />
          );
        })}
      </Rows>
      {tabs.length > MOST && (
        <button type="button" className="cnow__more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${tabs.length}`}
        </button>
      )}
    </Section>
  );
}
