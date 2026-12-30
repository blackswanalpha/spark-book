/* ============================================================
   sparkBook · src/studio/director/TurnView.tsx
   One turn. While the agent works, every step shows. Once it is done
   the steps fold into one line, and what is left is the answer and the
   files it changed.
   ============================================================ */
import { memo, useState } from "react";
import { Icon } from "@ui/Icon";
import type { Item, Step, StepKind, Turn } from "../../agents/thread";
import { splitMarks } from "../marks";
import { SaidAbout } from "./About";
import { Changed, Count, Diff } from "./Diff";
import { Made } from "./Made";
import { Prose } from "./Prose";
import { inside, plural, span, useNow } from "./words";

export const STEP_ICONS: Record<StepKind, string> = {
  command: "terminal", read: "file", edit: "pencil", search: "search", web: "globe", agent: "robot", tool: "wrench",
};

const StepRow = memo(function StepRow({ step, root, helped }: { step: Step; root: string; helped: number }) {
  const [open, setOpen] = useState(false);
  const diff = step.files?.map((f) => f.diff).filter(Boolean).join("\n");
  const detail = step.detail && step.detail !== step.title ? step.detail : null;
  const more = Boolean(diff || detail || step.output);
  const sum = step.files?.reduce((a, f) => ({ added: a.added + f.added, removed: a.removed + f.removed }), { added: 0, removed: 0 });
  return (
    <div className={`step is-${step.status}`}>
      <button type="button" className="step__row" aria-expanded={more ? open : undefined} disabled={!more} onClick={() => setOpen(!open)}>
        <Icon name={STEP_ICONS[step.step]} size={14} />
        <span className={`step__title ${step.step === "command" && !detail ? "is-code" : ""}`}>{inside(step.title, root)}</span>
        {helped > 0 && <span className="step__more">{plural(helped, "step")}</span>}
        {sum && <Count f={sum} />}
        {step.status === "failed" && <span className="step__failed">Failed</span>}
        {step.status === "declined" && <span className="step__more">Declined</span>}
        {more && <Icon name="chevron-right" size={11} className="step__fold" />}
      </button>
      {open && (
        <div className="step__body">
          {detail && <pre className="step__code">{inside(detail, root)}</pre>}
          {diff ? <Diff text={diff} /> : step.output && <pre className="step__out">{step.output}</pre>}
        </div>
      )}
    </div>
  );
});

function Items({ items, all, root, onSignIn }: { items: Item[]; all: Item[]; root: string; onSignIn: () => void }) {
  return (
    <>
      {items.map((i) => {
        if (i.kind === "text") return <Prose key={i.id} text={i.text} root={root} />;
        if (i.kind === "note") {
          return (
            <div key={i.id} className={`tnote is-${i.tone}`} role={i.tone === "error" ? "alert" : undefined}>
              <p>{i.text}</p>
              {i.signIn && <button type="button" className="director__link" onClick={onSignIn}>Sign in</button>}
            </div>
          );
        }
        // What a helper agent did counts on the step that started it.
        if (i.parent) return null;
        const helped = i.step === "agent" ? all.filter((x) => x.kind === "step" && x.parent === i.id).length : 0;
        return <StepRow key={i.id} step={i} root={root} helped={helped} />;
      })}
    </>
  );
}

/** How long it has been at it. Alone, so that a second draws one word.
    No ring turns beside it, here or in the list: that has the engine draw
    the window sixty times a second for as long as an agent works. */
export function Doing({ since, label }: { since: number; label: string }) {
  const now = useNow(1000);
  return <p className="doing">{label} <span>{span(now - since)}</span></p>;
}

const HOW = { done: "Worked for", stopped: "Stopped after", failed: "Failed after" };

/** What the user said, and what it was about. */
export function Asked({ text }: { text: string }) {
  const said = splitMarks(text);
  return (
    <div className="turn__asked">
      {said.text}
      {said.about.length > 0 && <SaidAbout lines={said.about} />}
    </div>
  );
}

interface Props { thread: string; turn: Turn; root: string; waiting: boolean; onSignIn: () => void; onRetry: (() => void) | null }

export const TurnView = memo(function TurnView({ thread, turn, root, waiting, onSignIn, onRetry }: Props) {
  const [open, setOpen] = useState(false);
  const { items, end } = turn;
  const shared = { all: items, root, onSignIn };
  const steps = items.filter((i) => i.kind === "step" && !i.parent).length;
  // What it said after its last step is the answer.
  const cut = end ? items.map((i) => i.kind === "step").lastIndexOf(true) + 1 : 0;
  const took = turn.how && end ? `${HOW[turn.how]} ${span(end - turn.start)}` : null;
  return (
    <article className="turn">
      <Asked text={turn.asked} />
      {took && (steps > 0 ? (
        <>
          <button type="button" className="turn__fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            {took}<span>{plural(steps, "step")}</span><Icon name="chevron-right" size={11} />
          </button>
          {open && <div className="turn__work"><Items items={items.slice(0, cut)} {...shared} /></div>}
        </>
      ) : turn.how !== "done" && <p className="turn__fold">{took}</p>)}
      <Items items={items.slice(cut)} {...shared} />
      <Made thread={thread} turn={turn} />
      {end ? <Changed turn={turn} root={root} /> : !waiting && <Doing since={turn.start} label="Working" />}
      {onRetry && turn.how === "failed" && <button type="button" className="director__link" onClick={onRetry}>Try again</button>}
    </article>
  );
});
