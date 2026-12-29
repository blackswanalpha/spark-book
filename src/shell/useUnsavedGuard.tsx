/* ============================================================
   sparkBook · src/shell/useUnsavedGuard.tsx
   Asks before unsaved work is dropped: closing a tab, closing a
   project, quitting, restarting. One dialog, whatever the reason.
   ============================================================ */
import { useCallback, useRef, useState } from "react";
import { hostErrorMessage } from "@bridge/checkpoint";
import { flushSurfaces, useDocs, type OpenDoc } from "@store/documents";
import UnsavedChangesModal, { type UnsavedChoice } from "./UnsavedChangesModal";

interface Ask { ids: string[]; names: string[]; context?: string }

export function useUnsavedGuard() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = useRef<((go: boolean) => void) | null>(null);

  const settle = useCallback((go: boolean) => {
    const resolve = answer.current;
    answer.current = null;
    setAsk(null);
    resolve?.(go);
  }, []);

  /** Resolves true once the documents `pick` gives may be let go. */
  const mayDrop = useCallback((pick: () => OpenDoc[], context?: string): Promise<boolean> => {
    // An editor may still hold the last thing typed.
    flushSurfaces();
    const dirty = pick().filter((d) => d.dirty);
    if (dirty.length === 0) return Promise.resolve(true);
    // A second request while one is waiting answers the first "stay".
    answer.current?.(false);
    return new Promise((resolve) => {
      answer.current = resolve;
      setBusy(false);
      setError(null);
      setAsk({ ids: dirty.map((d) => d.id), names: dirty.map((d) => d.name), context });
    });
  }, []);

  const onChoose = async (choice: UnsavedChoice) => {
    if (choice !== "save") return settle(choice === "discard");
    if (!ask) return;
    const asked = answer.current;
    setBusy(true);
    setError(null);
    const res = await useDocs.getState().saveAllDirty(ask.ids);
    // Another question took this one's place. It has its own answer to give.
    if (answer.current !== asked) return;
    setBusy(false);
    if (res.errors.length > 0) setError(hostErrorMessage(res.errors[0].error));
    // The save dialog was dismissed: back to the question.
    else if (!res.cancelled) settle(true);
  };

  const names = ask?.names ?? [];
  const modal = (
    <UnsavedChangesModal
      open={ask !== null}
      onOpenChange={() => { /* closing is a choice, and onChoose settles it */ }}
      documentName={names[0] ?? ""}
      description={names.length > 1
        ? `You have unsaved changes in ${names.length} files: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ", …" : ""}.`
        : undefined}
      saveLabel={names.length > 1 ? "Save All" : "Save"}
      context={ask?.context}
      busy={busy}
      errorMessage={error}
      onChoose={(c) => void onChoose(c)}
    />
  );
  return { mayDrop, modal };
}
