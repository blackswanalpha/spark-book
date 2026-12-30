/* ============================================================
   sparkBook · src/studio/Studio.tsx

   Studio mode: what the agents make on the stage, and the agent beside
   it. With nothing on the stage the agent has all the room.

   It lies over the editor and the terminal, which stay as they are under
   it, so no shell changes size when the mode does.
   ============================================================ */
import { memo, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { OpenDoc } from "@store/documents";
import { useThreads, type ThreadInfo } from "@store/threads";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { useWidthSteps } from "@ui/useWidthSteps";
import { isMac } from "@shell/shortcuts";
import { ADAPTERS } from "../agents";
import { Director } from "./director/Director";
import { focusBox, focusStage } from "./focus";
import { DIRECTOR_DEFAULT, DIRECTOR_MAX, DIRECTOR_MIN, toggleDirector, useStudio } from "./layout";
import { NowPlaying } from "./NowPlaying";
import { useSound } from "./sound";
import { Stage } from "./stage/Stage";
import { clock, useTakes, useTakesOf } from "./takes";
import "./Studio.css";

/** Beside each other from here on, one above the other below it. */
const WIDE = 720;
const STAGE_MIN = 320;

function Divider({ row }: { row: React.RefObject<HTMLDivElement> }) {
  const width = useStudio((s) => s.width);
  const { setWidth } = useStudio.getState();
  const most = Math.max(DIRECTOR_MIN, Math.min(DIRECTOR_MAX, (row.current?.clientWidth || Infinity) - STAGE_MIN));
  return (
    <div
      className="studio__divider" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize the agent panel"
      aria-valuenow={Math.min(width, most)} aria-valuemin={DIRECTOR_MIN} aria-valuemax={most}
      onDoubleClick={() => setWidth(DIRECTOR_DEFAULT)}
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
        // Drawn straight on the element: a drag must not render the player.
        const move = (m: PointerEvent) => {
          px = Math.max(DIRECTOR_MIN, Math.min(DIRECTOR_MAX, box.width - STAGE_MIN, box.right - m.clientX));
          row.current?.style.setProperty("--director", `${px}px`);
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

const NEWS: Partial<Record<ThreadInfo["stand"], string>> = { waiting: "needs an answer", done: "is done", failed: "failed" };
/** Says how the agents stand to who cannot see the list. */
function News() {
  const threads = useThreads((s) => s.threads);
  const stood = useRef(new Map(threads.map((t) => [t.id, t.stand])));
  const [news, setNews] = useState("");
  useEffect(() => {
    for (const t of threads) {
      const was = stood.current.get(t.id);
      stood.current.set(t.id, t.stand);
      if (was && was !== t.stand && NEWS[t.stand]) setNews(`${ADAPTERS[t.agent].name} ${NEWS[t.stand]}: ${t.title}`);
    }
  }, [threads]);
  return <p className="visually-hidden" role="status">{news}</p>;
}

export const Studio = memo(function Studio({ doc, tabs, surfaceRef }: { doc: OpenDoc | null; tabs: ReactNode; surfaceRef: Ref<HTMLDivElement> }) {
  const row = useRef<HTMLDivElement>(null);
  useWidthSteps(row, [WIDE]);
  const open = useStudio((s) => s.director);
  const width = useStudio((s) => s.width);
  const sound = useSound((s) => s.id !== null);
  // The keyboard does not stay in a panel that was put away.
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    if (open) focusBox(); else focusStage();
  }, [open]);
  return (
    <section className="studio" aria-label="Studio">
      <News />
      {tabs}
      <div className="studio__row" ref={row} data-staged={doc ? "" : undefined} style={{ "--director": `${width}px` } as React.CSSProperties}>
        {(doc || sound) && <Stage doc={doc} surfaceRef={surfaceRef} />}
        {doc && open && <Divider row={row} />}
        <Director docked={doc !== null} hidden={doc !== null && !open} />
      </div>
    </section>
  );
});

function Versions({ path }: { path: string }) {
  const takes = useTakesOf(path);
  const comparing = useTakes((s) => (s.comparing?.path === path ? s.comparing.take.id : null));
  if (!takes.length) return null;
  return (
    <DropdownRoot>
      <DropdownTrigger className="studio__tool" aria-label={`Earlier versions, ${takes.length}`} title="Compare with an earlier version">
        <Icon name="history" size={15} /><span>Versions</span><b>{takes.length}</b>
      </DropdownTrigger>
      <DropdownContent
        align="end"
        entries={takes.map((t) => ({ id: t.id, label: clock(t.at), checked: t.id === comparing }))}
        onSelect={(id) => { const take = takes.find((t) => t.id === id); if (take) useTakes.getState().compare(path, take); }}
      />
    </DropdownRoot>
  );
}

/** For the window's top bar. */
export const StudioTools = memo(function StudioTools({ doc }: { doc: OpenDoc | null }) {
  const open = useStudio((s) => s.director);
  const needed = useThreads((s) => s.threads.some((t) => !t.settled && t.stand === "waiting"));
  const calls = needed && !open;
  return (
    <div className="studio__tools">
      <NowPlaying front={doc?.id ?? null} />
      {doc && <>
      {doc.path && <Versions path={doc.path} />}
      <button
        type="button" className="topbar__btn" aria-pressed={open}
        aria-label={calls ? "Agent panel, an agent needs an answer" : "Agent panel"} title={`${calls ? "An agent needs an answer. " : ""}${open ? "Hide" : "Show"} the agent (${isMac ? "⌘" : "Ctrl+"}.)`}
        onClick={toggleDirector}
      >
        <Icon name="agents" size={16} />
        {calls && <i className="studio__calls" />}
      </button>
      </>}
    </div>
  );
});
