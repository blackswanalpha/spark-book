/* ============================================================
   sparkBook · src/studio/director/AskCard.tsx
   What the agent waits for: leave to do something, a plan to agree to,
   or an answer. It stands over the composer, so it is always in view.
   ============================================================ */
import { useEffect, useState } from "react";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import type { Ask, Question, Reply } from "../../agents/thread";
import { isMac } from "@shell/shortcuts";
import { Diff } from "./Diff";
import { Prose } from "./Prose";
import { STEP_ICONS } from "./TurnView";
import { inside } from "./words";

const LEAVE = { command: "Run this command?", edit: "Change this file?", web: "Open this page?" } as Record<string, string>;
const YES = isMac ? "⌘↵" : "Ctrl ↵";

type Of<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;
interface Props<K extends Ask["kind"]> { ask: Of<K>; name: string; root: string; onReply: (r: Reply) => void }

/** Ctrl+Enter is yes from anywhere, unless it sends what is written. */
function useYes(yes: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
      // It sent a message, and the box is empty by now.
      if (e.defaultPrevented) return;
      // Nobody says yes to what they do not see.
      if (document.querySelector(".dialog[data-state='open'], .director[hidden]")) return;
      e.preventDefault();
      yes();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}

function Approve({ ask, name, root, onReply }: Props<"approve">) {
  useYes(() => onReply({ allow: true }));
  const title = inside(ask.title, root);
  return (
    <>
      <h3><Icon name={STEP_ICONS[ask.step]} size={15} />{LEAVE[ask.step] ?? `Let ${name} use this?`}</h3>
      {title && <p className="ask__title">{title}</p>}
      {ask.step === "edit" ? <Diff text={ask.detail} /> : <pre className="step__code">{inside(ask.detail, root)}</pre>}
      {ask.why && <p className="ask__why">{ask.why}</p>}
      <div className="ask__do">
        <Button variant="primary" size="sm" title={YES} onClick={() => onReply({ allow: true })}>Allow once</Button>
        {ask.always && <Button size="sm" onClick={() => onReply({ allow: true, always: true })}>Allow in this thread</Button>}
        <Button variant="ghost" size="sm" onClick={() => onReply({ allow: false })}>Decline</Button>
        <kbd>{YES}</kbd>
      </div>
    </>
  );
}

function Plan({ ask, root, onReply }: Props<"plan">) {
  const [change, setChange] = useState("");
  // With a change written down, the yes is to send that.
  useYes(() => onReply(change.trim() ? { allow: false, message: change.trim() } : { allow: true }));
  return (
    <>
      <h3><Icon name="checklist" size={15} />Go ahead with this plan?</h3>
      <div className="ask__plan"><Prose text={ask.detail} root={root} /></div>
      <form
        className="ask__do"
        onSubmit={(e) => { e.preventDefault(); onReply({ allow: false, message: change.trim() || "Keep planning." }); }}
      >
        <Button type="button" variant="primary" size="sm" title={YES} onClick={() => onReply({ allow: true })}>Go ahead</Button>
        <input className="ask__field" value={change} placeholder="Or say what to change" aria-label="What to change" onChange={(e) => setChange(e.target.value)} />
        <Button type="submit" variant="ghost" size="sm">{change.trim() ? "Send" : "Keep planning"}</Button>
      </form>
    </>
  );
}

function One({ q, chosen, own, onChoose, onOwn }: {
  q: Question; chosen: string[]; own: string; onChoose: (label: string) => void; onOwn: (text: string) => void;
}) {
  return (
    <fieldset className="ask__q">
      <legend>{q.text}</legend>
      {q.options.map((o) => (
        <button key={o.label} type="button" role={q.many ? "checkbox" : "radio"} aria-checked={chosen.includes(o.label)} className="ask__option" onClick={() => onChoose(o.label)}>
          <span className="ask__mark" aria-hidden>{chosen.includes(o.label) && <Icon name="check" size={11} />}</span>
          <span>{o.label}{o.about && <small>{o.about}</small>}</span>
        </button>
      ))}
      <input className="ask__field" value={own} placeholder={q.options.length ? "Something else" : "Your answer"} aria-label={`Your own answer to: ${q.text}`} onChange={(e) => onOwn(e.target.value)} />
    </fieldset>
  );
}

function Questions({ ask, onReply }: Props<"question">) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  const answerTo = (q: Question, c = chosen): string[] => {
    const mine = own[q.id]?.trim();
    return mine ? (q.many ? [...(c[q.id] ?? []), mine] : [mine]) : c[q.id] ?? [];
  };
  // With one question and one answer to give, the click is the answer.
  const atOnce = ask.questions.length === 1 && !ask.questions[0].many;
  const written = Object.values(own).some((t) => t.trim());
  const whole = ask.questions.every((q) => answerTo(q).length);
  const send = (c = chosen) => onReply({ answers: Object.fromEntries(ask.questions.map((q) => [q.id, answerTo(q, c)])) });
  const choose = (q: Question, label: string) => {
    const was = chosen[q.id] ?? [];
    const next = { ...chosen, [q.id]: !q.many ? [label] : was.includes(label) ? was.filter((l) => l !== label) : [...was, label] };
    setChosen(next);
    setOwn({ ...own, ...(q.many ? {} : { [q.id]: "" }) });
    if (atOnce) onReply({ answers: { [q.id]: [label] } });
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (whole) send(); }}>
      {ask.questions.map((q) => (
        <One key={q.id} q={q} chosen={chosen[q.id] ?? []} own={own[q.id] ?? ""} onChoose={(l) => choose(q, l)} onOwn={(t) => setOwn({ ...own, [q.id]: t })} />
      ))}
      {(!atOnce || written) && <div className="ask__do"><Button type="submit" variant="primary" size="sm" disabled={!whole}>Answer</Button></div>}
    </form>
  );
}

export function AskCard({ ask, name, root, more, onReply }: { ask: Ask; name: string; root: string; more: number; onReply: (r: Reply) => void }) {
  return (
    <section className="ask" aria-label={`${name} waits for you`}>
      {ask.kind === "approve" && <Approve ask={ask} name={name} root={root} onReply={onReply} />}
      {ask.kind === "plan" && <Plan ask={ask} name={name} root={root} onReply={onReply} />}
      {ask.kind === "question" && <Questions ask={ask} name={name} root={root} onReply={onReply} />}
      {more > 0 && <p className="ask__why">{more} more after this</p>}
    </section>
  );
}
