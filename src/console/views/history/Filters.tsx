/* sparkBook · src/console/views/history/Filters.tsx · fewer sessions, where there is something to choose. */
import { useRef } from "react";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { useWidthSteps } from "@ui/useWidthSteps";
import { ADAPTERS } from "../../../agents";
import type { AgentId } from "../../../agents/thread";
import type { choices, Filters as By } from "./find";

/** From here on there is room for the last one in words. */
const STEPS = [340];

function Choice({ name, all, value, options, onPick }: {
  name: string;
  all: string;
  value: string | null;
  options: { id: string; label: string }[];
  onPick: (id: string | null) => void;
}) {
  const label = options.find((o) => o.id === value)?.label;
  return (
    <DropdownRoot>
      <DropdownTrigger className="hist__filter" data-on={label ? "" : undefined} aria-label={label ? `${name}: ${label}` : name}>
        <span>{label ?? name}</span>
        <Icon name="chevron-down" size={11} />
      </DropdownTrigger>
      <DropdownContent
        entries={[{ id: "", label: all, checked: !label }, { separator: true, id: "s" }, ...options.map((o) => ({ ...o, checked: o.id === value }))]}
        onSelect={(id) => onPick(id || null)}
      />
    </DropdownRoot>
  );
}

export function Filters({ by, from, onChange }: { by: By; from: ReturnType<typeof choices>; onChange: (to: Partial<By>) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useWidthSteps(row, STEPS);
  if (!from.agents.length && !from.branches.length && !from.pulls) return null;
  return (
    <div className="hist__filters" ref={row} role="group" aria-label="Filter">
      {from.agents.length > 0 && (
        <Choice name="Agent" all="All agents" value={by.agent} options={from.agents.map((id) => ({ id, label: ADAPTERS[id].name }))} onPick={(id) => onChange({ agent: id as AgentId | null })} />
      )}
      {from.branches.length > 0 && (
        <Choice name="Branch" all="All branches" value={by.branch} options={from.branches.map((id) => ({ id, label: id }))} onPick={(branch) => onChange({ branch })} />
      )}
      {from.pulls && (
        <button type="button" className="hist__filter hist__filter--pulls" data-on={by.pulls ? "" : undefined} aria-pressed={by.pulls} aria-label="With a pull request" title="With a pull request" onClick={() => onChange({ pulls: !by.pulls })}>
          <Icon name="git-pull-request" size={13} />
          <span>With a pull request</span>
        </button>
      )}
    </div>
  );
}
