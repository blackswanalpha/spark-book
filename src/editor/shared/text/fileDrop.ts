/* ============================================================
   sparkBook · src/editor/shared/text/fileDrop.ts

   Files dragged onto a text surface from the desktop. The host keeps
   them from the page and reports their paths as an event of the window,
   in device pixels.
   ============================================================ */
import { useEffect, useRef, type RefObject } from "react";
import { isTauri } from "@bridge/commands";
import { openPath } from "@shell/openDocument";
import { describeError } from "@store/explorer";
import { toast } from "./toast";

export interface Point { x: number; y: number }

/** Opens what is dropped on `root`, except what `take` says it used. */
export function useFileDrop(root: RefObject<HTMLElement>, take?: (path: string, at: Point) => boolean): void {
  const taker = useRef(take);
  taker.current = take;
  useEffect(() => {
    if (!isTauri) return;
    let stop = () => {};
    let gone = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type !== "drop") return;
        const at = { x: payload.position.x / devicePixelRatio, y: payload.position.y / devicePixelRatio };
        const r = root.current?.getBoundingClientRect();
        if (!r || at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) return;
        for (const path of payload.paths) {
          if (taker.current?.(path, at)) continue;
          openPath(path).catch((e: unknown) => toast("error", "Could not open the file", describeError(e)));
        }
      }))
      .then((off) => { if (gone) off(); else stop = off; })
      .catch(() => {});
    return () => { gone = true; stop(); };
  }, [root]);
}
