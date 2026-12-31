/* ============================================================
   sparkBook · src/console/ConsoleRow.tsx
   The editor and its terminals, with the console on their right.

   The children never move in the tree, whatever the console does:
   unmounting the terminal drawer ends every shell.
   ============================================================ */
import { Suspense, lazy, memo, useRef, type ReactNode, type RefObject } from "react";
import { useProjects } from "@store/projects";
import { useWidthSteps } from "@ui/useWidthSteps";
import { CONSOLE_DEFAULT, CONSOLE_MAX, CONSOLE_MIN, WORK_MIN, useConsole } from "./layout";
import "./ConsoleRow.css";

const Console = lazy(() => import("./Console"));

/** From here on there is room for both. Below it the console lies over the editor. */
const BESIDE = WORK_MIN + CONSOLE_MIN;

export const ConsoleRow = memo(function ConsoleRow({ inert, children }: { inert: boolean; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useWidthSteps(row, [BESIDE]);
  const open = useConsole((s) => s.open);
  const width = useConsole((s) => s.width);
  const project = useProjects((s) => s.projects.find((p) => p.id === s.activeId) ?? null);
  return (
    <div className="crow" ref={row} style={{ "--console": `${width}px` } as React.CSSProperties} {...(inert ? { inert: "" } : {})}>
      {children}
      {open && <Divider row={row} />}
      {open && (
        <aside className="crow__pane" aria-label="Console">
          <Suspense fallback={null}>
            {/* A project's view starts anew, and what it asked is kept by project. */}
            <Console key={project?.id ?? ""} project={project} />
          </Suspense>
        </aside>
      )}
    </div>
  );
});

function Divider({ row }: { row: RefObject<HTMLDivElement> }) {
  const width = useConsole((s) => s.width);
  const { setWidth } = useConsole.getState();
  const most = Math.max(CONSOLE_MIN, Math.min(CONSOLE_MAX, (row.current?.clientWidth || Infinity) - WORK_MIN));
  return (
    <div
      className="crow__divider" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize the console"
      aria-valuenow={Math.min(width, most)} aria-valuemin={CONSOLE_MIN} aria-valuemax={most}
      onDoubleClick={() => setWidth(CONSOLE_DEFAULT)}
      onKeyDown={(e) => {
        const by = e.key === "ArrowLeft" ? 16 : e.key === "ArrowRight" ? -16 : 0;
        if (!by) return;
        e.preventDefault();
        setWidth(Math.min(width, most) + by);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !row.current) return;
        e.preventDefault();
        const el = e.currentTarget;
        const box = row.current.getBoundingClientRect();
        el.setPointerCapture(e.pointerId);
        el.classList.add("is-dragging");
        let px = width;
        // Drawn straight on the element: a drag must not render the lists.
        const move = (m: PointerEvent) => {
          px = Math.max(CONSOLE_MIN, Math.min(CONSOLE_MAX, box.width - WORK_MIN, box.right - m.clientX));
          row.current?.style.setProperty("--console", `${px}px`);
        };
        const end = () => {
          el.classList.remove("is-dragging");
          el.removeEventListener("pointermove", move);
          el.removeEventListener("lostpointercapture", end);
          setWidth(px);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("lostpointercapture", end);
      }}
    />
  );
}
