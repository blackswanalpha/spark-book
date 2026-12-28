/* The editable parts of a shot, shared by the board and the list. */
import { useId, useState, type KeyboardEvent } from "react";
import * as RP from "@radix-ui/react-popover";
import { formatLength, parseSeconds, patchShot, type Shot } from "@/content/shots";
import { undoWhenClean, useDraft, useSurface, GrowingText, LineInput } from "./surface";
import { matching, MOVE_SUGGESTIONS, SIZE_SUGGESTIONS, tidySize, type Suggestion } from "./sizes";

type TextFieldName = "name" | "sound" | "action" | "voice";

const COPY: Record<TextFieldName, { label: string; placeholder: string }> = {
  name: { label: "Name", placeholder: "Name this shot" },
  sound: { label: "Sound", placeholder: "Music or effect" },
  action: { label: "Action", placeholder: "What happens" },
  voice: { label: "Voiceover", placeholder: "What the voice says" },
};

export function ShotText({ index, field, value, className }: {
  index: number; field: TextFieldName; value: string; className?: string;
}) {
  const { write } = useSurface();
  const { label, placeholder } = COPY[field];
  const Field = field === "action" || field === "voice" ? GrowingText : LineInput;
  return (
    <Field
      field={field}
      value={value}
      className={className}
      aria-label={`${label} of shot ${index + 1}`}
      placeholder={placeholder}
      spellCheck={field !== "sound"}
      onCommit={(text) => write((raw) => patchShot(raw, index, { [field]: text }))}
    />
  );
}

/** The length of a shot. Empty, it shows what the voiceover will take. */
export function ShotLength({ index, shot, preview }: { index: number; shot: Shot; preview?: number }) {
  const { docId, write } = useSurface();
  const shown = preview ?? shot.duration;
  const draft = useDraft(shown === null ? "" : formatLength(shown), (text) => {
    const seconds = parseSeconds(text);
    if (seconds !== null || !text.trim()) write((raw) => patchShot(raw, index, { duration: seconds }));
  }, null);
  const invalid = draft.text.trim() !== "" && parseSeconds(draft.text) === null;
  const step = (by: number) => {
    const from = parseSeconds(draft.text) ?? shot.seconds;
    draft.change(formatLength(Math.max(0.5, Math.round((from + by) * 10) / 10)));
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      data-field="duration"
      className="shots__input shots__length"
      value={draft.text}
      placeholder={shot.seconds ? `~${formatLength(shot.seconds)}` : "Length"}
      title={shot.duration !== null ? "Length. Up and Down change it by half a second."
        : shot.seconds ? "Estimated from the voiceover at 150 words a minute. Type a length to set it."
        : "No length yet. Type one, or write the voiceover."}
      aria-label={`Length of shot ${index + 1}`}
      aria-invalid={invalid || undefined}
      onFocus={(e) => e.target.select()}
      onChange={(e) => draft.change(e.target.value)}
      onBlur={draft.end}
      onKeyDown={(e) => {
        undoWhenClean(e, draft.clean, docId);
        if (e.key === "Enter") draft.flush();
        if (e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        step(e.key === "ArrowUp" ? 0.5 : -0.5);
      }}
    />
  );
}

export function ShotSize({ index, value }: { index: number; value: string }) {
  return <Suggest index={index} field="size" label="Size" value={value} all={SIZE_SUGGESTIONS} tidy={tidySize} />;
}

export function ShotMove({ index, value }: { index: number; value: string }) {
  return <Suggest index={index} field="move" label="Move" value={value} all={MOVE_SUGGESTIONS} tidy={(t) => t.trim()} />;
}

/** A line of text with suggestions. Any other word is as good: the list
    follows the typing and never replaces it on its own. */
function Suggest({ index, field, label, value, all, tidy }: {
  index: number; field: "size" | "move"; label: string; value: string; all: Suggestion[]; tidy: (text: string) => string;
}) {
  const { docId, write } = useSurface();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const save = (text: string) => write((raw) => patchShot(raw, index, { [field]: tidy(text) }));
  const draft = useDraft(value, save, null);
  // The whole list for a field that is only being looked at.
  const items = matching(all, draft.clean ? "" : draft.text);
  const shown = open && items.length > 0;
  const close = () => { setOpen(false); setAt(-1); };
  const pick = (text: string) => { draft.change(text); draft.flush(); close(); };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    undoWhenClean(e, draft.clean, docId);
    if (e.ctrlKey || e.metaKey) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && shown && !e.altKey) {
      e.preventDefault();
      setAt((at + step + items.length + (at < 0 && step < 0 ? 1 : 0)) % items.length);
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (shown && at >= 0) pick(items[at].value);
      else { draft.flush(); close(); }
    }
  };

  return (
    <RP.Root open={shown} onOpenChange={(o) => { if (!o) close(); }}>
      <RP.Anchor asChild>
        <input
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          data-field={field}
          className={`shots__input shots__${field}`}
          value={draft.text}
          placeholder={label}
          aria-label={`${label} of shot ${index + 1}`}
          aria-expanded={shown}
          aria-controls={shown ? id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={shown && at >= 0 ? `${id}-${at}` : undefined}
          onChange={(e) => { draft.change(e.target.value); setOpen(true); setAt(-1); }}
          onClick={() => setOpen(true)}
          onBlur={() => { draft.end(); close(); }}
          onKeyDown={onKeyDown}
        />
      </RP.Anchor>
      <RP.Portal>
        <RP.Content
          className="popover shots-suggest"
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <ul id={id} role="listbox" aria-label={label}>
            {items.map((s, i) => (
              <li
                key={s.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === at}
                // The field keeps the keyboard; losing it would close the list first.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pick(s.value)}
              >
                <span>{s.value}</span>
                {s.hint && <span className="shots-suggest__hint">{s.hint}</span>}
              </li>
            ))}
          </ul>
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}
