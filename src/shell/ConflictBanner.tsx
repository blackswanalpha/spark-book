/* ============================================================
   sparkBook · src/shell/ConflictBanner.tsx
   Shown over a file that changed on disk while it has unsaved edits.
   Nothing is overwritten on either side until one of these is chosen.
   ============================================================ */
import { useState } from "react";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { hostErrorMessage } from "@bridge/checkpoint";
import { useDocs, type OpenDoc } from "@store/documents";
import { saveAs } from "./save";
import "./ConflictBanner.css";

export function ConflictBanner({ doc }: { doc: Pick<OpenDoc, "id" | "name"> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(hostErrorMessage(e));
    }
    setBusy(false);
  };
  const { revert, saveDocument } = useDocs.getState();

  return (
    <div className="conflict" role="alert">
      <Icon name="alert" size={15} />
      <p>{error ?? `Another program changed ${doc.name}, and you have unsaved edits here.`}</p>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void saveAs(doc.id)}>Save a copy…</Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        title="Replace the file with what is in this editor"
        onClick={() => void choose(async () => {
          const res = await saveDocument(doc.id, { overwrite: true });
          if (!res.ok && res.reason === "error") throw res.error;
        })}
      >
        Keep mine
      </Button>
      <Button
        size="sm"
        disabled={busy}
        title="Load the file. Undo brings your edits back."
        onClick={() => void choose(() => revert(doc.id))}
      >
        Load theirs
      </Button>
    </div>
  );
}
