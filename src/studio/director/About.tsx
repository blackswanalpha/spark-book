/* ============================================================
   sparkBook · src/studio/director/About.tsx
   What the next message is about: the file on the stage and what was
   pointed at, each of which can be left out.
   ============================================================ */
import { useEffect } from "react";
import { useDocs } from "@store/documents";
import { FileIcon } from "@ui/FileIcon";
import { Icon } from "@ui/Icon";
import { focusBox } from "../focus";
import { nameOf } from "../kinds";
import { FileName } from "../library/FileName";
import { useMarks } from "../marks";
import { startPointing, wayToPoint } from "../stage/point";

export function About() {
  const doc = useDocs((s) => (s.active ? s.docs[s.active] ?? null : null));
  const { marks, without, pointing } = useMarks();
  const { drop, leaveOut } = useMarks.getState();
  const stage = doc?.path ?? null;
  // Left out for as long as it is on the stage, and in again the next time.
  useEffect(() => { if (without && without !== stage) leaveOut(null); }, [stage, without, leaveOut]);
  const whole = stage && stage !== without && !marks.some((m) => m.path === stage);
  if (!stage && !marks.length) return null;
  return (
    <div className="about" role="group" aria-label="This message is about">
      {whole && (
        <span className="chip" title={stage}>
          <FileIcon name={nameOf(stage)} size={13} /><FileName name={nameOf(stage)} />
          <button type="button" aria-label={`Leave out ${nameOf(stage)}`} title="Leave it out" onClick={() => { leaveOut(stage); focusBox(); }}><Icon name="x" size={10} /></button>
        </span>
      )}
      {marks.map((m) => (
        <span key={m.id} className="chip is-mark" title={`${m.path}\n${m.say}`}>
          <Icon name="point" size={13} /><span>{m.path === stage ? m.label : `${nameOf(m.path)}, ${m.label}`}</span>
          <button type="button" aria-label={`Leave out ${m.label}`} title="Leave it out" onClick={() => { drop(m.id); focusBox(); }}><Icon name="x" size={10} /></button>
        </span>
      ))}
      {doc && stage && (stage === without
        ? <button type="button" className="chip is-do" onClick={() => { leaveOut(null); focusBox(); }}><Icon name="plus" size={12} />{nameOf(stage)}</button>
        : wayToPoint(doc) && (
          <button type="button" className="chip is-do" aria-pressed={pointing} title="Show the agent what you mean on the stage" onPointerDown={(e) => e.preventDefault()} onClick={() => startPointing(doc)}>
            <Icon name="point" size={13} />Point
          </button>
        ))}
    </div>
  );
}

/** The same in a message that was sent. */
export function SaidAbout({ lines }: { lines: string[] }) {
  return (
    <ul className="turn__about">
      {lines.map((l, i) => {
        const cut = l.indexOf(", ");
        const path = cut < 0 ? l : l.slice(0, cut);
        return <li key={i} title={l}><Icon name={cut < 0 ? "file" : "point"} size={12} /><span><b>{nameOf(path)}</b>{cut < 0 ? "" : l.slice(cut)}</span></li>;
      })}
    </ul>
  );
}
