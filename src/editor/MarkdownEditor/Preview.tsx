/* ============================================================
   sparkBook · src/editor/MarkdownEditor/Preview.tsx

   The rendered document beside the Markdown source. React would hand
   the browser the whole page again on every key: ten seconds of layout
   for a 5 MB file. So the page is kept here, and an edit replaces only
   the blocks it changed. A click on the box of a task ticks it in the
   source.
   ============================================================ */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { play } from "@editor/CodeEditor/play";
import { selectsPage } from "@editor/CodeEditor/selectPage";
import { trackElementScroll } from "@editor/CodeEditor/viewState";
import { keep, recall } from "@editor/shared/kept";
import { linkTarget, resolveFrom } from "@editor/shared/text/links";
import { forgetPictures, isPicture, showPicture } from "@editor/shared/text/pictures";
import { undoWay, type UndoWay } from "@editor/SvgEditor/undoKeys";
import { Colours } from "./fences";
import { render, type Block, type Rendered } from "./renderMd";
import "@editor/shared/text/tasks.css";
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

/** A box is called what stands beside it, without the blocks below. */
function nameBoxes(page: DocumentFragment): void {
  for (const box of page.querySelectorAll("li.task input")) {
    const beside = [...box.parentNode!.childNodes].filter((n) => !/^(UL|OL|PRE|BLOCKQUOTE|DIV|H\d)$/.test(n.nodeName));
    box.setAttribute("aria-label", beside.map((n) => n.textContent).join("").trim() || "Task");
  }
}

/** What stands at the top of the pane: a block, and how much of it is
    above. Pixels from the start of the page would not do: the height of a
    block that has not been in view is a guess. */
interface Place { block: number; above: number }

const topOf = (el: Element) => el.getBoundingClientRect().top;

function placeIn(pane: Element, page: Element): Place {
  const top = topOf(pane);
  let from = 0;
  let to = page.children.length - 1;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (page.children[middle].getBoundingClientRect().bottom <= top) from = middle + 1;
    else to = middle;
  }
  return { block: from, above: page.children[from] ? top - topOf(page.children[from]) : 0 };
}

/** Goes to `place`, and again until the blocks around it have settled. */
function goTo(place: Place, pane: Element, page: Element, still = 0): void {
  const block = page.children[place.block];
  if (!block) return;
  const was = pane.scrollTop;
  pane.scrollTop += topOf(block) + place.above - topOf(pane);
  const next = pane.scrollTop === was ? still + 1 : 0;
  if (next < 6) requestAnimationFrame(() => goTo(place, pane, page, next));
}

interface Props {
  docId: string;
  raw: string;
  docPath: string | null;
  /** Ticks or clears the task on line `line` of the source, counted from 0.
      False when the line has no such task. */
  onTick: (line: number, on: boolean) => boolean;
  /** Undo and redo pressed on a box, which has the focus after a click. */
  onUndo: (way: UndoWay) => void;
}

const boxesIn = (page: Element) => [...page.querySelectorAll<HTMLInputElement>("li.task input")];

export function Preview({ docId, raw, docPath, onTick, onUndo }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useState(forgetPictures);
  const shown = useRef<{ blocks: Block[]; docPath: string | null }>({ blocks: [], docPath });
  const rendered = useRef<Rendered | null>(null);
  /** Shows text that is still waiting for a pause in the typing. */
  const catchUp = useRef<(() => void) | null>(null);

  useEffect(() => {
    const page = ref.current!;
    const pane = page.parentElement!;
    return trackElementScroll(pane, () => {
      if (pane.isConnected) keep(docId, "previewAt", placeIn(pane, page));
    });
  }, [docId]);

  useEffect(() => selectsPage(ref.current!, ref.current!), []);

  const colours = useRef<Colours | null>(null);
  useLayoutEffect(() => () => {
    colours.current?.stop();
    colours.current = null;
  }, []);

  useLayoutEffect(() => {
    const update = () => {
      catchUp.current = null;
      const page = ref.current!;
      const place = rendered.current ? undefined : recall<Place>(docId, "previewAt");
      // Pictures are found from the document's folder.
      if (shown.current.docPath !== docPath) page.replaceChildren();
      const was = shown.current.docPath === docPath ? shown.current.blocks : [];
      rendered.current = render(raw, rendered.current);
      const now = rendered.current.blocks;
      shown.current = { blocks: now, docPath };
      const most = Math.min(was.length, now.length);
      let head = 0;
      while (head < most && was[head].html === now[head].html) head++;
      let tail = 0;
      while (tail < most - head && was[was.length - 1 - tail].html === now[now.length - 1 - tail].html) tail++;

      // Built in a template, where pictures do not start loading.
      const fresh = document.createElement("template");
      fresh.innerHTML = now.slice(head, now.length - tail).map((b) => b.html).join("");
      showPictures(fresh.content, docPath);
      nameBoxes(fresh.content);
      const code = [...fresh.content.querySelectorAll<HTMLElement>("pre[data-lang]")];
      const held = page.contains(document.activeElement) ? boxesIn(page).indexOf(document.activeElement as HTMLInputElement) : -1;
      for (let gone = was.length - head - tail; gone > 0; gone--) page.childNodes[head].remove();
      page.insertBefore(fresh.content, page.childNodes[head] ?? null);
      if (held >= 0) boxesIn(page)[held]?.focus({ preventScroll: true });
      (colours.current ??= new Colours()).add(code);
      page.classList.toggle("md-rendered--long", now.length > 500);
      if (place) goTo(place, page.parentElement!, page);
    };
    if (raw.length <= AT_ONCE) return update();
    catchUp.current = update;
    const timer = setTimeout(update, pauseFor(raw.length));
    return () => clearTimeout(timer);
  }, [docId, raw, docPath]);

  const tick = (e: React.MouseEvent) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement)) return;
    const { checked } = box;
    catchUp.current?.();
    // The text around it has changed, so another box is there now.
    if (!box.isConnected) return;
    const page = ref.current!;
    let el: Element = box;
    while (el.parentElement !== page) el = el.parentElement!;
    const at = [...page.children].indexOf(el);
    const block = shown.current.blocks[at];
    // The browser has ticked the box already. With the block down as ticked
    // too it is not made anew, which would take the focus off the box.
    const mark = `data-line="${box.dataset.line}"`;
    const [from, to] = checked ? [`${mark}>`, `${mark} checked>`] : [`${mark} checked>`, `${mark}>`];
    shown.current.blocks[at] = { ...block, html: block.html.replace(from, to) };
    if (onTick(block.line + Number(box.dataset.line), checked)) return play(box, "is-ticked");
    shown.current.blocks[at] = block;
    e.preventDefault();
  };

  const undo = (e: React.KeyboardEvent) => {
    const way = e.target instanceof HTMLInputElement && undoWay(e);
    if (!way) return;
    e.preventDefault();
    onUndo(way);
  };

  return <div ref={ref} className="md-rendered" onClick={tick} onKeyDown={undo} />;
}
