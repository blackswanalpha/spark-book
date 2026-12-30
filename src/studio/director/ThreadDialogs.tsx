/* ============================================================
   sparkBook · src/studio/director/ThreadDialogs.tsx
   Rename a thread, or delete it. Asked for from the list and the bar.
   And whether to quit while agents are at work, which ends them.
   ============================================================ */
import { memo, useState } from "react";
import { create } from "zustand";
import { hostErrorMessage } from "@bridge/checkpoint";
import { MAX_TITLE, useThreads } from "@store/threads";
import { Button } from "@ui/Button";
import { Dialog, DialogFooter } from "@ui/Dialog";
import { Input } from "@ui/Input";
import { forgetThread, workingThreads } from "../../agents/runtime";
import { plural } from "./words";

interface Asked { what: "rename" | "delete" | "quit" | null; id: string; answer?: (quit: boolean) => void }
const useAsked = create<Asked>(() => ({ what: null, id: "" }));
export const askToRename = (id: string) => useAsked.setState({ what: "rename", id });
export const askToDelete = (id: string) => useAsked.setState({ what: "delete", id });
const close = () => answerQuit(false);
function answerQuit(quit: boolean) {
  const { answer } = useAsked.getState();
  useAsked.setState({ what: null, answer: undefined });
  answer?.(quit);
}
/** Whether agents at work may be ended. Yes at once when there are none. */
export function mayEndAgents(): Promise<boolean> {
  if (!workingThreads().length) return Promise.resolve(true);
  // Asked again while it still asks: the earlier close waits no longer.
  useAsked.getState().answer?.(false);
  return new Promise((answer) => useAsked.setState({ what: "quit", answer }));
}

function Rename({ id }: { id: string }) {
  const [title, setTitle] = useState(() => useThreads.getState().get(id)?.title ?? "");
  const save = () => {
    if (title.trim()) useThreads.getState().change(id, { title: title.trim().slice(0, MAX_TITLE) });
    close();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Input autoFocus aria-label="Name" value={title} maxLength={MAX_TITLE} onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!title.trim()}>Rename</Button>
      </DialogFooter>
    </form>
  );
}

function Delete({ id }: { id: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    forgetThread(id).then(close, (e) => { setError(hostErrorMessage(e)); setBusy(false); });
  };
  return (
    <>
      {error && <p role="alert" className="director__error">{error}</p>}
      <DialogFooter>
        <Button variant="ghost" onClick={close}>Cancel</Button>
        <Button variant="danger" loading={busy} onClick={go}>Delete</Button>
      </DialogFooter>
    </>
  );
}

export const ThreadDialogs = memo(function ThreadDialogs() {
  const { what, id } = useAsked();
  const working = what === "quit" ? workingThreads().length : 0;
  return (
    <>
      <Dialog open={what === "rename"} onOpenChange={(o) => !o && close()} title="Rename thread" size="sm">
        <Rename key={id} id={id} />
      </Dialog>
      <Dialog
        open={what === "delete"} onOpenChange={(o) => !o && close()} title="Delete this thread?" size="sm"
        description="What was said is deleted from this computer. The files it changed stay as they are."
      >
        <Delete key={id} id={id} />
      </Dialog>
      <Dialog
        open={what === "quit"} onOpenChange={(o) => !o && close()} title="Quit while agents work?" size="sm"
        description={`${plural(working, "thread")} will stop. What was said is kept, and each goes on with your next message.`}
      >
        <DialogFooter>
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={() => answerQuit(true)}>Quit</Button>
        </DialogFooter>
      </Dialog>
    </>
  );
});
