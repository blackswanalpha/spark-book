/* ============================================================
   sparkBook · src/console/views/now/Tasks.tsx
   The commands that the project declares, one click from running.
   ============================================================ */
import { useState } from "react";
import { Icon } from "@ui/Icon";
import { lastTaskFor, runTask, type ProjectTask } from "@shell/project/tasks";
import { makeWay } from "../../layout";
import { Section } from "../../parts";

const MOST = 6;

export function Tasks({ root, tasks }: { root: string; tasks: readonly ProjectTask[] }) {
  // Under the pointer the order stays, or a second click runs another task.
  const [last, setLast] = useState(() => lastTaskFor(root)?.id);
  const settle = () => setLast(lastTaskFor(root)?.id);
  const at = tasks.findIndex((t) => t.id === last);
  const inOrder = at < 0 ? tasks : [tasks[at], ...tasks.slice(0, at), ...tasks.slice(at + 1)];
  // "npm" in front of every name says nothing where all of them are npm's.
  const mixed = new Set(tasks.map((t) => t.source)).size > 1;
  return (
    <Section
      title="Tasks"
      count={tasks.length}
      action={tasks.length > MOST && (
        <button type="button" className="console__link" onClick={() => window.dispatchEvent(new CustomEvent("spark:command", { detail: { id: "project.runTask" } }))}>
          All tasks
        </button>
      )}
    >
      <ul
        className="cnow__tasks"
        onPointerLeave={settle}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(":hover")) settle(); }}
      >
        {inOrder.slice(0, MOST).map((t) => {
          const name = mixed ? t.label : t.id.slice(t.source.length + 1);
          return (
            <li key={t.id}>
              <button type="button" aria-label={`Run ${name}`} title={`${t.id === last ? "Run again" : "Run"}: ${t.command}`} onClick={() => { runTask(root, t); makeWay(); }}>
                {t.id === last && <Icon name="refresh" size={12} />}
                <span>{name}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
