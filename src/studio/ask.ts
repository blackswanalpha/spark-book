/* sparkBook · src/studio/ask.ts · puts words in the message box, to send as they are or to go on from. */
import { useThreads } from "@store/threads";
import { focusBox } from "./focus";
import { showDirector } from "./layout";
import { useMarks } from "./marks";

export function askAgent(text: string): void {
  const { activeId, get, change, draft, setDraft } = useThreads.getState();
  const thread = activeId ? get(activeId) : null;
  // Pressed twice, it is asked once.
  const after = (was: string) => (was.includes(text) ? was : [was, text].filter((t) => t.trim()).join("\n\n"));
  if (thread) change(thread.id, { draft: after(thread.draft) }); else setDraft(after(draft));
  // It is about the file on the stage.
  useMarks.getState().leaveOut(null);
  showDirector();
  focusBox();
}
