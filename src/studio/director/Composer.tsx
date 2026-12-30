/* ============================================================
   sparkBook · src/studio/director/Composer.tsx
   Where a message is written, with who gets it and what they may do.
   ============================================================ */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import type { Access, AgentId, Model } from "../../agents/thread";
import { ADAPTERS } from "../../agents";
import { useTalks } from "../../agents/runtime";
import { useMarks } from "../marks";
import { About } from "./About";

const TALL = 260;

/** A choice in the composer's bar. */
export function Choice({ label, icon, name, entries, onSelect }: {
  label: string; icon?: string; name: string; entries: DropdownEntry[]; onSelect: (id: string) => void;
}) {
  return (
    <DropdownRoot>
      <DropdownTrigger className="choice" aria-label={`${name}: ${label}`} title={name}>
        {icon && <Icon name={icon} size={13} />}
        <span>{label}</span>
        <Icon name="chevron-down" size={10} />
      </DropdownTrigger>
      <DropdownContent entries={entries} onSelect={onSelect} />
    </DropdownRoot>
  );
}

const NONE: Model[] = [];

/** The model a thread talks to. Null is what the agent takes by itself. */
export function ModelChoice({ agent, model, named = false, onChange }: {
  agent: AgentId; model: string | null; named?: boolean; onChange: (model: string | null) => void;
}) {
  const models = useTalks((s) => s.models[agent]) ?? NONE;
  const { name } = ADAPTERS[agent];
  const chosen = model === null ? null : models.find((m) => m.id === model)?.name ?? model;
  return (
    <Choice
      name="Model"
      label={named ? [name, chosen].filter(Boolean).join(" · ") : chosen ?? "Default model"}
      entries={[
        { id: "", label: "Default model", hint: models.find((m) => m.id === "default")?.about || `What ${name} is set to`, checked: model === null },
        ...models.filter((m) => m.id !== "default").map((m) => ({ id: m.id, label: m.name, checked: m.id === model })),
      ]}
      onSelect={(id) => onChange(id || null)}
    />
  );
}

export function AccessChoice({ agent, access, onChange }: { agent: AgentId; access: Access; onChange: (a: Access) => void }) {
  const levels = ADAPTERS[agent].access;
  return (
    <Choice
      name="What it may do"
      icon={access === "full" ? "unlock" : "lock"}
      label={levels.find((l) => l.id === access)?.name ?? ""}
      entries={levels.map((l) => ({ id: l.id, label: l.name, hint: l.about, checked: l.id === access }))}
      onSelect={(id) => onChange(id as Access)}
    />
  );
}

interface Props {
  /** What is kept of an unsent message. It changes here, and when a message
      comes back that could not be sent. */
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onStop?: () => void;
  placeholder: string;
  working?: boolean;
  /** The message before is still being prepared. */
  busy?: boolean;
  disabled?: boolean;
  children: ReactNode;
}

export function Composer({ draft, onDraft, onSend, onStop, placeholder, working = false, busy = false, disabled = false, children }: Props) {
  const [text, setText] = useState(draft);
  const field = useRef<HTMLTextAreaElement>(null);
  const kept = useRef(draft);
  const now = useRef({ text, onDraft });
  now.current = { text, onDraft };

  // Written down in pauses: every letter would draw the list of threads.
  const keep = () => {
    if (now.current.text === kept.current) return;
    kept.current = now.current.text;
    now.current.onDraft(kept.current);
  };
  useEffect(() => { const t = setTimeout(keep, 300); return () => clearTimeout(t); }, [text]);
  useEffect(() => {
    window.addEventListener("pagehide", keep);
    return () => { window.removeEventListener("pagehide", keep); keep(); };
  }, []);
  useEffect(() => {
    if (draft === kept.current) return;
    kept.current = draft;
    setText(draft);
  }, [draft]);

  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, TALL)}px`;
  }, [text]);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  // Who pointed at something wants to say something about it.
  const marks = useMarks((s) => s.marks.length);
  const had = useRef(marks);
  useEffect(() => {
    if (marks > had.current) field.current?.focus({ preventScroll: true });
    had.current = marks;
  }, [marks]);

  const send = () => {
    if (!text.trim() || disabled || busy) return;
    // Sending can take this form away at once, and what goes away is kept.
    now.current.text = kept.current = "";
    setText("");
    onDraft("");
    onSend(text);
  };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <About />
      <textarea
        ref={field}
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label="Message"
        data-takes-keys
        onChange={(e) => setText(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          // In an empty box it says yes to what the agent asks.
          if ((e.ctrlKey || e.metaKey) && !text.trim()) return;
          e.preventDefault();
          send();
        }}
      />
      <div className="composer__bar">
        {children}
        <span className="composer__gap" />
        {busy && <span className="composer__busy" role="status">Saving a copy first…</span>}
        {working && (
          <button type="button" className="composer__stop" aria-label="Stop" title="Stop" onClick={() => { onStop?.(); field.current?.focus({ preventScroll: true }); }}><Icon name="stop" size={13} weight="fill" /></button>
        )}
        {(!working || text.trim()) && (
          <button type="submit" className="composer__send" aria-label={working ? "Send after this turn" : "Send"} title={working ? "Send after this turn (Enter)" : "Send (Enter)"} disabled={!text.trim() || disabled || busy}>
            <Icon name="arrow-up" size={15} weight="bold" />
          </button>
        )}
      </div>
    </form>
  );
}
