/* ============================================================
   sparkBook · src/editor/MarkdownEditor/Preview.tsx

   The rendered document beside the Markdown source. React would hand
   the browser the whole page again on every key: ten seconds of layout
   for a 5 MB file. So the page is kept here, and an edit replaces only
   the blocks it changed.
   ============================================================ */
import { useLayoutEffect, useRef, useState } from "react";
import { linkTarget, resolveFrom } from "@editor/shared/text/links";
import { forgetPictures, isPicture, showPicture } from "@editor/shared/text/pictures";
import { Colours } from "./fences";
import { renderBlocks } from "./renderMd";
import "./Preview.css";

/** Characters that are rendered at once. More than this waits for a pause
    in the typing, a longer one the longer the file. */
const AT_ONCE = 50_000;
const pauseFor = (length: number) => Math.min(1_500, 150 + length / 4_000);

/** Pictures named by path are the document's, not the app's own files. */
function showPictures(page: DocumentFragment, docPath: string | null): void {
  for (const img of page.querySelectorAll("img")) {
    const target = linkTarget(img.getAttribute("src") ?? "");
    if (target.kind !== "file") continue;
    img.removeAttribute("src");
    if (!docPath || !isPicture(target.path)) continue;
    showPicture(img, resolveFrom(docPath, target.path)).catch(() => {});
  }
}

export function Preview({ raw, docPath }: { raw: string; docPath: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useState(forgetPictures);
  const shown = useRef<{ blocks: string[]; docPath: string | null }>({ blocks: [], docPath });

  const colours = useRef<Colours | null>(null);
  useLayoutEffect(() => () => {
    colours.current?.stop();
    colours.current = null;
  }, []);

  useLayoutEffect(() => {
    const update = () => {
      const page = ref.current!;
      // Pictures are found from the document's folder.
      if (shown.current.docPath !== docPath) page.replaceChildren();
      const was = shown.current.docPath === docPath ? shown.current.blocks : [];
      const now = renderBlocks(raw);
      shown.current = { blocks: now, docPath };
      const most = Math.min(was.length, now.length);
      let head = 0;
      while (head < most && was[head] === now[head]) head++;
      let tail = 0;
      while (tail < most - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;

      // Built in a template, where pictures do not start loading.
      const fresh = document.createElement("template");
      fresh.innerHTML = now.slice(head, now.length - tail).join("");
      showPictures(fresh.content, docPath);
      const code = [...fresh.content.querySelectorAll<HTMLElement>("pre[data-lang]")];
      for (let gone = was.length - head - tail; gone > 0; gone--) page.childNodes[head].remove();
      page.insertBefore(fresh.content, page.childNodes[head] ?? null);
      (colours.current ??= new Colours()).add(code);
      page.classList.toggle("md-rendered--long", now.length > 500);
    };
    if (raw.length <= AT_ONCE) return update();
    const timer = setTimeout(update, pauseFor(raw.length));
    return () => clearTimeout(timer);
  }, [raw, docPath]);

  return <div ref={ref} className="md-rendered" />;
}
