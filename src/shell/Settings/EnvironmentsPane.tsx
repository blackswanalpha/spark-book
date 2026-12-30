/* ============================================================
   sparkBook · src/shell/Settings/EnvironmentsPane.tsx
   Settings, Environments: where shells and coding agents run. This
   computer, and machines reached over SSH. After T3 Code's screen of the
   same name (MIT), without the parts that need its server.

   A machine is checked when the user asks and right after it was added,
   never by itself. The check cannot answer a question, so whatever needs
   an answer (a password, a new host key) is sent to a terminal.
   ============================================================ */
import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from "react";
import { agentFind } from "@bridge/agents";
import { envHosts, envLocal, type LocalInfo, type Why } from "@bridge/environments";
import { MAX_NAME, loadEnvironments, nameOf, useEnvironments, type Check, type Machine } from "@store/environments";
import { AGENTS, newShell, openOn, startAgent, type Agent } from "@shell/agents";
import { setMode } from "@shell/desk/mode";
import { useShortPath } from "@shell/projects/homeDir";
import { addressText, readAddress, type AddressField, type Typed } from "@shell/ssh";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { Input } from "@ui/Input";
import { useAppVersion } from "@version";
import "./EnvironmentsPane.css";

/** `onLeave` closes Settings and then does what it was given. */
export function EnvironmentsPane({ onLeave }: { onLeave: (then: () => void) => void }) {
  const machines = useEnvironments((s) => s.machines);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => void loadEnvironments(), []);

  /** Desktop mode does not show a terminal. */
  const go = (start: () => void) => onLeave(() => {
    setMode("terminal");
    start();
  });

  const pinned = machines.filter((m) => m.pinned);
  const others = machines.filter((m) => !m.pinned);
  const list = (of: Machine[]) => (
    <ul className="envs__list">
      {of.map((m) => <MachineRow key={m.id} machine={m} go={go} />)}
    </ul>
  );

  return (
    <div className="envs">
      <ThisComputer go={go} />

      <div className="envs__head">
        <h4 className="envs__title">SSH machines</h4>
        <Button ref={addButton} size="sm" icon="plus" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add machine</Button>
      </div>
      {adding && <AddMachine onDone={() => { setAdding(false); addButton.current?.focus(); }} />}
      {!machines.length && !adding && (
        <p className="envs__empty">No machines yet. Add one that you reach over SSH, to open shells and start agents on it from here.</p>
      )}
      {pinned.length > 0 && <h5 className="envs__group">Pinned</h5>}
      {pinned.length > 0 && list(pinned)}
      {pinned.length > 0 && others.length > 0 && <h5 className="envs__group">Other machines</h5>}
      {others.length > 0 && list(others)}
    </div>
  );
}

type Go = (start: () => void) => void;

/* ---------- Rows ---------- */

function Row({ icon, name, title, children }: { icon: string; name: ReactNode; title?: string; children: ReactNode }) {
  return (
    <div className="env">
      <Icon name={icon} size={16} className="env__icon" />
      <div className="env__name" title={title}>{name}</div>
      {children}
    </div>
  );
}

/** Opens a menu. Not a `Button`: motion turns Enter on one into a press as
    well, and the menu it opens would close in the same moment. */
const MenuButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  ({ className = "", ...rest }, ref) => <button ref={ref} type="button" className={`btn btn--sm ${className}`} {...rest} />,
);

function Actions({ of, missing, note, onShell, onAgent, children }: {
  of: string;
  /** Agents that are known not to be there. */
  missing: (agent: Agent) => boolean;
  note: string;
  onShell: () => void;
  onAgent: (agent: Agent) => void;
  children?: ReactNode;
}) {
  const picked = useRef<Agent>();
  return (
    <div className="env__actions">
      <Button size="sm" icon="terminal" aria-label={`Open terminal on ${of}`} onClick={onShell}>Open terminal</Button>
      <DropdownRoot>
        <DropdownTrigger asChild>
          <MenuButton aria-label={`Start an agent on ${of}`}>Start agent<Icon name="chevron-down" size={12} /></MenuButton>
        </DropdownTrigger>
        <DropdownContent
          align="end"
          entries={AGENTS.map((a) => ({ id: a.id, label: a.name, icon: "terminal", ...(missing(a) && { disabled: true, hint: note }) }))}
          onSelect={(id) => { picked.current = AGENTS.find((a) => a.id === id); }}
          onCloseAutoFocus={(e) => {
            // The terminal takes the keyboard, so the menu has to be gone.
            const agent = picked.current;
            picked.current = undefined;
            if (!agent) return;
            e.preventDefault();
            onAgent(agent);
          }}
        />
      </DropdownRoot>
      {children}
    </div>
  );
}

function ThisComputer({ go }: { go: Go }) {
  const version = useAppVersion();
  const short = useShortPath();
  const [info, setInfo] = useState<LocalInfo | null>(null);
  /** Where each agent is, or null. Not in here while it is looked for. */
  const [found, setFound] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let on = true;
    envLocal().then((i) => { if (on) setInfo(i); }, () => {});
    for (const { id } of AGENTS) {
      agentFind(id).then((path) => { if (on) setFound((f) => ({ ...f, [id]: path })); }, () => {});
    }
    return () => { on = false; };
  }, []);
  const name = info?.name || "This computer";

  return (
    <Row icon="desktop" name={name} title={name}>
      <Actions
        of="this computer"
        missing={(a) => found[a.id] === null}
        note="Not installed"
        onShell={() => go(newShell)}
        onAgent={(a) => go(() => startAgent(a))}
      />
      <div className="env__about">
        <p>{["This computer", info?.os, `sparkBook ${version}`].filter(Boolean).join(" · ")}</p>
        <ul className="env__agents" aria-label="Agents on this computer">
          {AGENTS.map(({ id, name: agent }) => {
            const path = found[id];
            return (
              <li key={id}>
                <span>{agent}</span>
                {path
                  ? <code title={path}>{short(path)}</code>
                  : <span className="env__none">{path === null ? "Not installed" : "Looking…"}</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </Row>
  );
}

/** What went wrong, and what to do about it. */
const WHY: Record<Exclude<Why, "other">, string> = {
  noSsh: "The ssh program is not installed on this computer. Install OpenSSH, then check again.",
  changedKey: "The machine answers with another host key than before. Find out why before you connect. If it was set up again, remove its old key with ssh-keygen -R.",
  unknownKey: "This computer has not seen its host key yet. Open a terminal on it once and answer yes, if the key is the right one.",
  signIn: "It did not accept a key from this computer. Open a terminal to sign in with a password, or add your public key on the machine.",
  noName: "No machine with this name was found. Check the host.",
  refused: "The machine is there but refused the connection. Check the port, and that its SSH server is running.",
  noRoute: "There is no way to it from this network. Check your network or VPN.",
  slow: "It did not answer in time. Check that it is on and can be reached from this network.",
  noShell: "It answered, but gave no shell that sparkBook can use. Open a terminal to see what it says.",
};

function said(check: Check | undefined): { status: string; detail?: string; failed?: boolean } {
  switch (check?.state) {
    case undefined: return { status: "Not checked" };
    case "checking": return { status: "Checking…" };
    case "failed": return {
      status: "Could not connect",
      detail: check.why !== "other" ? WHY[check.why]
        : check.said ? `ssh says: ${check.said}` : "ssh gave no reason. Open a terminal to see more.",
      failed: true,
    };
    case "connected": {
      const names = AGENTS.filter((a) => check.agents?.includes(a.id)).map((a) => a.name).join(", ");
      const agents = check.agents ? names || "No agents found" : "Its shell took too long to say which agents it has";
      return { status: "Connected", detail: [check.os, agents].filter(Boolean).join(" · ") };
    }
  }
}

function MachineRow({ machine, go }: { machine: Machine; go: Go }) {
  const { id, pinned } = machine;
  const check = useEnvironments((s) => s.checks[id]);
  const { check: look, pin, remove } = useEnvironments.getState();
  const [doing, setDoing] = useState<"rename" | "remove" | null>(null);
  const picked = useRef<string>();
  const more = useRef<HTMLButtonElement>(null);
  const name = nameOf(machine);
  const { status, detail, failed } = said(check);

  /** Back to the row, with the keyboard unless it went somewhere else. */
  const stop = (keyboard = true) => {
    setDoing(null);
    if (keyboard) more.current?.focus();
  };
  const onMenu = (what: string) => {
    if (what === "pin") pin(id, !pinned);
    else setDoing(what as "rename" | "remove");
  };

  return (
    <li>
      <Row
        icon="hard-drives"
        title={doing === "rename" ? undefined : name}
        name={doing === "rename" ? <Rename machine={machine} onDone={stop} /> : name}
      >
        <Actions
          of={name}
          missing={(a) => check?.state === "connected" && check.agents?.includes(a.id) === false}
          note="Not found there"
          onShell={() => go(() => openOn(machine))}
          onAgent={(a) => go(() => openOn(machine, a))}
        >
          <DropdownRoot>
            <DropdownTrigger asChild>
              <MenuButton ref={more} className="btn--icon" aria-label={`More for ${name}`}><Icon name="more" size={14} /></MenuButton>
            </DropdownTrigger>
            <DropdownContent
              align="end"
              entries={[
                { id: "pin", label: pinned ? "Unpin" : "Pin", icon: pinned ? "unpin" : "pin" },
                { id: "rename", label: "Rename", icon: "pencil" },
                { separator: true, id: "s" },
                { id: "remove", label: "Remove…", icon: "trash", destructive: true },
              ]}
              onSelect={(what) => { picked.current = what; }}
              onCloseAutoFocus={(e) => {
                const what = picked.current;
                picked.current = undefined;
                if (!what) return;
                if (what !== "pin") e.preventDefault();
                onMenu(what);
              }}
            />
          </DropdownRoot>
        </Actions>

        <div className="env__about" aria-live="polite">
          <p className="env__line">
            <span className="env__address" title={`SSH ${addressText(machine)}`}>SSH {addressText(machine)}</span>
            <span aria-hidden>·</span>
            <span className={failed ? "env__failed" : undefined}>{status}</span>
            {/* Not taken away or disabled during a check, which would lose the keyboard's place. */}
            <button type="button" className="env__check" aria-label={`Check ${name}`} aria-disabled={check?.state === "checking"} onClick={() => void look(id)}>
              {check ? "Check again" : "Check"}
            </button>
          </p>
          {detail && <p>{detail}</p>}
          {machine.folder && <p>Starts in <code>{machine.folder}</code></p>}
        </div>

        {doing === "remove" && (
          <div className="env__ask" role="group" aria-label={`Remove ${name}`} data-escape onKeyDown={(e) => { if (e.key === "Escape") stop(); }}>
            <p>Remove {name} from sparkBook? Nothing changes on the machine.</p>
            <Button size="sm" autoFocus onClick={() => stop()}>Cancel</Button>
            <Button size="sm" variant="danger" onClick={() => remove(id)}>Remove</Button>
          </div>
        )}
      </Row>
    </li>
  );
}

function Rename({ machine, onDone }: { machine: Machine; onDone: (keyboard: boolean) => void }) {
  const [draft, setDraft] = useState(machine.name);
  const over = useRef(false);
  const end = (save: boolean, keyboard: boolean) => {
    // Going away takes the focus off the field, which ends it once more.
    if (over.current) return;
    over.current = true;
    if (save) useEnvironments.getState().rename(machine.id, draft);
    onDone(keyboard);
  };
  return (
    <Input
      inputSize="sm"
      autoFocus
      data-escape
      aria-label="Machine name"
      value={draft}
      placeholder={machine.host}
      maxLength={MAX_NAME}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => end(true, false)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // Or the same key presses the button that takes the focus.
        e.preventDefault();
        end(e.key === "Enter", true);
      }}
    />
  );
}

/* ---------- Adding ---------- */

const NOTHING: Typed = { host: "", user: "", port: "", folder: "" };
const MAX_SUGGESTED = 8;

function AddMachine({ onDone }: { onDone: () => void }) {
  const [typed, setTyped] = useState(NOTHING);
  const [name, setName] = useState("");
  const [wrong, setWrong] = useState<{ field: AddressField; problem: string } | null>(null);
  const [hosts, setHosts] = useState<string[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const machines = useEnvironments((s) => s.machines);
  const ids = useId();
  useEffect(() => {
    let on = true;
    envHosts().then((h) => { if (on) setHosts(h); }, () => {});
    return () => { on = false; };
  }, []);
  // The suggestions push its buttons out of a short pane.
  useEffect(() => form.current?.scrollIntoView({ block: "nearest" }), [hosts]);

  const focus = (field: AddressField) => form.current?.querySelector<HTMLInputElement>(`[name=${field}]`)?.focus();
  const put = (field: AddressField, value: string) => {
    setTyped({ ...typed, [field]: value });
    if (wrong?.field === field) setWrong(null);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const address = readAddress(typed);
    if ("problem" in address) {
      setWrong(address);
      focus(address.field);
      return;
    }
    const { add, check } = useEnvironments.getState();
    void check(add(address, name));
    onDone();
  };

  const part = typed.host.trim().toLowerCase();
  const suggested = hosts
    .filter((h) => h !== typed.host && h.toLowerCase().includes(part) && !machines.some((m) => m.host === h))
    .slice(0, MAX_SUGGESTED);

  const field = (key: AddressField, label: string, rest: { placeholder: string; autoFocus?: boolean; inputMode?: "numeric" }) => (
    <label className={`envs__field envs__field--${key}`}>
      <span>{label}</span>
      <Input
        name={key}
        value={typed[key]}
        invalid={wrong?.field === key}
        aria-invalid={wrong?.field === key}
        aria-describedby={wrong?.field === key ? `${ids}-wrong` : undefined}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(e) => put(key, e.target.value)}
        {...rest}
      />
    </label>
  );

  return (
    <form
      ref={form}
      className="envs__form"
      aria-label="Add a machine"
      data-escape
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === "Escape") onDone(); }}
    >
      {field("host", "Host", { placeholder: "build.example.com", autoFocus: true })}
      {suggested.length > 0 && (
        <div className="envs__suggested" role="group" aria-label="From your SSH config">
          <span>From your SSH config</span>
          {suggested.map((h) => (
            <button key={h} type="button" onClick={() => { put("host", h); focus("host"); }}>{h}</button>
          ))}
        </div>
      )}
      {field("user", "User (optional)", { placeholder: "From your SSH config" })}
      {field("port", "Port (optional)", { placeholder: "22", inputMode: "numeric" })}
      <label className="envs__field">
        <span>Name (optional)</span>
        <Input value={name} maxLength={MAX_NAME} placeholder={typed.host.trim() || "Build machine"} onChange={(e) => setName(e.target.value)} />
      </label>
      {field("folder", "Folder to start in (optional)", { placeholder: "~/projects" })}
      {wrong && <p className="envs__wrong" id={`${ids}-wrong`} role="alert">{wrong.problem}</p>}
      <div className="envs__buttons">
        <Button size="sm" variant="ghost" type="button" onClick={onDone}>Cancel</Button>
        <Button size="sm" variant="primary" type="submit">Add</Button>
      </div>
    </form>
  );
}
