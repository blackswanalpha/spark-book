/* ============================================================
   sparkBook · src/shell/desk/Prose.tsx
   What an agent wrote, as a page. It goes through the Markdown editor's
   renderer, which escapes any HTML in it. Text that grows a word at a
   time only gives the browser the blocks that changed.
   ============================================================ */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent } from "react";
import { Colours } from "@editor/MarkdownEditor/fences";
import { render, type Rendered } from "@editor/MarkdownEditor/renderMd";
import { followLink } from "@editor/shared/text/followLink";
import { linkTarget } from "@editor/shared/text/links";
import "@editor/MarkdownEditor/Preview.css";
import { setMode } from "./mode";

const Block = memo(function Block({ html, colours }: { html: string; colours: Colours }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Built in a template, where nothing loads. A picture is named by its
    // address, and none is fetched because an agent wrote it.
    const page = document.createElement("template");
    page.innerHTML = html;
    page.content.querySelectorAll("img").forEach((img) => img.replaceWith(img.alt));
    page.content.querySelectorAll("input").forEach((box) => { box.disabled = true; });
    const code = [...page.content.querySelectorAll<HTMLElement>("pre[data-lang]")];
    ref.current!.replaceChildren(page.content);
    colours.add(code);
  }, [html, colours]);
  return <div ref={ref} />;
});

export const Prose = memo(function Prose({ text, root }: { text: string; root: string }) {
  const was = useRef<Rendered | null>(null);
  const blocks = useMemo(() => (was.current = render(text, was.current)).blocks, [text]);
  const colours = useMemo(() => new Colours(), []);
  useEffect(() => () => colours.stop(), [colours]);
  const follow = (e: MouseEvent<HTMLDivElement>) => {
    const href = (e.target as Element).closest("a[href]")?.getAttribute("href");
    if (href && e.button !== 2 && linkTarget(href).kind === "file") setMode("terminal");
    followLink(e as unknown as Parameters<typeof followLink>[0], `${root}/thread.md`);
  };
  return (
    <div className="prose md-rendered" onClick={follow} onAuxClick={follow}>
      {blocks.map((b, i) => <Block key={i} html={b.html} colours={colours} />)}
    </div>
  );
});
