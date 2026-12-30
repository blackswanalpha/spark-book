/* ============================================================
   sparkBook · src/studio/director/Made.tsx
   The media a turn made or changed, to put on the stage or to hold
   against what was there before.
   ============================================================ */
import { memo, useState } from "react";
import type { Media } from "@bridge/library";
import { useDocs } from "@store/documents";
import { filesOf, type Turn } from "../../agents/thread";
import { FileName } from "../library/FileName";
import { Thumb } from "../library/Thumb";
import { putOnStage } from "../library/Tile";
import { useLibrary } from "../library/media";
import { nameOf } from "../kinds";
import { turnKey, useResults } from "../results";
import { useTakes, useTakesOf } from "../takes";

/** More than this is a render of single frames. */
const MOST = 8;

function One({ path, turn }: { path: string; turn: Turn }) {
  const known = useLibrary((s) => Object.values(s.roots).flatMap((r) => r.media ?? []).find((m) => m.path === path));
  const file: Media = known ?? { path, size: 0, modified: turn.end ?? turn.start };
  const onStage = useDocs((s) => (s.active ? s.docs[s.active]?.path === path : false));
  // As it was when this turn began.
  const before = useTakesOf(path).find((t) => t.at <= turn.start + 2000);
  const [over, setOver] = useState(false);
  const compare = () => {
    putOnStage(path);
    if (before) useTakes.getState().compare(path, before);
  };
  return (
    <li className="made" data-front={onStage || undefined}>
      <button type="button" className="made__show" data-opens-file aria-label={nameOf(path)} title={`Show ${nameOf(path)}`} onClick={() => putOnStage(path)} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
        <Thumb file={file} over={over} />
        <FileName name={nameOf(path)} />
      </button>
      {before && <button type="button" className="director__link" data-opens-file aria-label={`Compare ${nameOf(path)} with before`} onClick={compare}>Compare</button>}
    </li>
  );
}

export const Made = memo(function Made({ thread, turn }: { thread: string; turn: Turn }) {
  const all = useResults((s) => s[turnKey(thread, turn.id)]);
  // Text that the agent wrote itself is in the list of changes below.
  const listed = filesOf(turn).map((f) => f.path);
  const paths = all?.filter((p) => !/\.(md|markdown)$/i.test(p) || /\.shots\.md$/i.test(p) || !listed.some((l) => p === l || p.endsWith(`/${l}`)));
  if (!paths?.length) return null;
  return (
    <section className="mades" aria-label="What it made" data-one={paths.length === 1 || undefined}>
      <ul>{paths.slice(0, MOST).map((p) => <One key={p} path={p} turn={turn} />)}</ul>
      {paths.length > MOST && <p>and {paths.length - MOST} more, in Media</p>}
    </section>
  );
});
