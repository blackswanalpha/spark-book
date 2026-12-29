/* ============================================================
   sparkBook · src/editor/MarkdownEditor/bring.ts

   Pictures and files brought into the source by paste or drag. Saving
   a picture takes a moment, in which the text can change, so its place
   is followed until the Markdown for it can go in.
   ============================================================ */
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useDocs } from "@store/documents";
import { describeError, useExplorer } from "@store/explorer";
import { clipboardPicture } from "@editor/Storyboard/frames";
import { isAbsolute } from "@editor/shared/text/links";
import { keepPicture, linkFile, pictureIn } from "@editor/shared/text/pictures";
import { toast } from "@editor/shared/text/toast";

interface Place { from: number; to: number }

export interface Bringing {
  extension: Extension;
  /** Adds the file at `path` where the pointer is, or at the caret. */
  addFile(view: EditorView, path: string, at: { x: number; y: number }): void;
}

export function bringing(docId: string): Bringing {
  const waiting = new Set<Place>();
  let ownDrag = false;

  const add = async (view: EditorView, { from, to }: Place, make: (docPath: string) => Promise<string>) => {
    const docPath = useDocs.getState().docs[docId]?.path;
    if (!docPath) return toast("info", "Save this document first", "Pictures are kept in a folder beside it.");
    const place = { from, to };
    waiting.add(place);
    try {
      const insert = await make(docPath);
      if (!view.dom.isConnected) {
        return toast("info", "The picture was saved but not added", `Add it to ${docPath} as ${insert}`);
      }
      view.dispatch({
        changes: { ...place, insert },
        selection: { anchor: place.from + insert.length },
        userEvent: "input.paste",
      });
    } catch (e) {
      toast("error", "Could not add the picture", describeError(e));
    } finally {
      waiting.delete(place);
    }
  };
  const under = (view: EditorView, at: { x: number; y: number }): Place => {
    const r = view.dom.getBoundingClientRect();
    const inside = at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
    const pos = inside ? view.posAtCoords(at, false) : view.state.selection.main.head;
    return { from: pos, to: pos };
  };
  const link = (path: string) => (docPath: string) => linkFile(docPath, path, useExplorer.getState().root);

  const extension = [
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      for (const place of waiting) {
        place.from = u.changes.mapPos(place.from, 1);
        place.to = Math.max(place.from, u.changes.mapPos(place.to, -1));
      }
    }),
    EditorView.domEventHandlers({
      paste(event, view) {
        const data = event.clipboardData;
        if (!data || data.getData("text/plain")) return false;
        const { from, to } = view.state.selection.main;
        const file = pictureIn(data);
        if (file) void add(view, { from, to }, (docPath) => keepPicture(docPath, file));
        else if (data.getData("text/uri-list")) return false;
        // Some webviews leave the picture out of the event.
        else void clipboardPicture().then((found) => {
          if (found) void add(view, { from, to }, (docPath) => keepPicture(docPath, found));
        });
        return true;
      },
      dragstart() { ownDrag = true; return false; },
      dragend() { ownDrag = false; return false; },
      drop(event, view) {
        const own = ownDrag;
        ownDrag = false;
        const at = { x: event.clientX, y: event.clientY };
        const file = pictureIn(event.dataTransfer);
        // The explorer drags a file as its path.
        const path = event.dataTransfer?.getData("text/plain") ?? "";
        if (file) void add(view, under(view, at), (docPath) => keepPicture(docPath, file));
        else if (!own && isAbsolute(path) && !path.includes("\n")) void add(view, under(view, at), link(path));
        else return false;
        event.preventDefault();
        return true;
      },
    }),
  ];
  return { extension, addFile: (view, path, at) => void add(view, under(view, at), link(path)) };
}
