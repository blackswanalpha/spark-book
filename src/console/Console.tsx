/* ============================================================
   sparkBook · src/console/Console.tsx
   The console: everything about the project in front, in four views.
   Now is what runs and what waits for the user, History the
   conversations with agents, Artifacts what came of them, Changes how
   the repositories stand.
   ============================================================ */
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { Project } from "@store/projects";
import { Icon } from "@ui/Icon";
import { Empty } from "./parts";
import { VIEWS, giveFocus, useConsole, type View } from "./layout";
import { Now } from "./views/Now";
import { History } from "./views/History";
import { Session } from "./views/Session";
import { Artifacts } from "./views/Artifacts";
import { Changes } from "./views/Changes";
import "./Console.css";

const NAMES: Record<View, string> = { now: "Now", history: "History", artifacts: "Artifacts", changes: "Changes" };
const SHOWN: Record<View, (p: { root: string }) => JSX.Element> = { now: Now, history: History, artifacts: Artifacts, changes: Changes };

export default function Console({ project }: { project: Project | null }) {
  const view = useConsole((s) => s.view);
  const session = useConsole((s) => s.session);
  const { show, setOpen } = useConsole.getState();
  const tabs = useRef<HTMLDivElement>(null);
  const root = project?.rootPath ?? null;
  // The view listens by now: a child's effects come before these.
  useEffect(giveFocus, []);

  const onKey = (e: KeyboardEvent) => {
    const at = VIEWS.indexOf(view);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? VIEWS.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = VIEWS[(to + VIEWS.length) % VIEWS.length];
    show(next);
    tabs.current?.querySelector<HTMLElement>(`#console-tab-${next}`)?.focus();
  };

  const View = SHOWN[view];
  return (
    <div className="console">
      <header className="console__head">
        <div className="console__tabs" role="tablist" aria-label="Console" ref={tabs} onKeyDown={onKey}>
          {VIEWS.map((v) => (
            <button
              key={v} id={`console-tab-${v}`} type="button" role="tab" className="console__tab"
              aria-selected={v === view} aria-controls="console-view" tabIndex={v === view ? 0 : -1} onClick={() => show(v)}
            >
              {NAMES[v]}
            </button>
          ))}
        </div>
        <button type="button" className="console__btn" aria-label="Close the console" title="Close the console (Ctrl+.)" onClick={() => setOpen(false)}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="console__view" id="console-view" role="tabpanel" aria-labelledby={`console-tab-${view}`}>
        {root === null
          ? <Empty>Open a folder to see what happened in it.</Empty>
          : session ? <Session key={`${session.agent} ${session.id}`} root={root} opened={session} /> : <View key={view} root={root} />}
      </div>
    </div>
  );
}
