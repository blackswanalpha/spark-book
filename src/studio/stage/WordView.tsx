/* ============================================================
   sparkBook · src/studio/stage/WordView.tsx
   A Word document as its pages. To look at: an agent writes it.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { renderAsync } from "docx-preview";
import { hostErrorMessage } from "@bridge/checkpoint";
import { extname, openUrl, readFileBase64 } from "@bridge/commands";
import { AskForButton } from "@editor/shared/AskFor";
import { NotShown } from "@lib/notShown";
import { base64ToBytes } from "@lib/binary";
import { useDocs } from "@store/documents";
import { nameOf } from "../kinds";
import { useVersion } from "./version";
import "./WordView.css";

const MARGIN = 48;

/** Office files that open here only to say what they are. */
const NOT_SHOWN: Record<string, string> = {
  doc: "Word documents from before 2007", pages: "Pages documents", epub: "EPUB books", odt: "OpenDocument texts", ppt: "PowerPoint decks", pptx: "PowerPoint decks", odp: "OpenDocument decks",
  xls: "Excel sheets", xlsx: "Excel sheets", ods: "OpenDocument sheets",
};

let made = 0;
/** The pages of a document. Its styles go by class, so every one gets a name
    of its own: two on screen would dress each other. */
export async function wordPages(path: string): Promise<HTMLElement> {
  const other = NOT_SHOWN[extname(path)];
  if (other) throw new NotShown(`sparkBook cannot show ${other}.`, "a PDF");
  const bytes = base64ToBytes(await readFileBase64(path));
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("This is not a Word document, or it is locked with a password.");
  const styles = document.createElement("div");
  const pages = document.createElement("div");
  await renderAsync(new Blob([bytes as BlobPart]), pages, styles, {
    className: `word${++made}`, inWrapper: true, renderAltChunks: false, useBase64URL: true, ignoreLastRenderedPageBreak: false, renderChanges: true,
  });
  // Bullets are signs of the Symbol and Wingdings fonts, which few have.
  for (const style of styles.querySelectorAll("style")) {
    style.textContent = style.textContent!.replace(/\uf0b7|\\f0b7/gi, "•").replace(/\uf0a7|\\f0a7/gi, "▪").replace(/\uf0d8|\\f0d8/gi, "➢").replace(/\uf0fc|\\f0fc/gi, "✓").replace(/\uf076|\\f076/gi, "❖");
  }
  const all = document.createElement("div");
  all.className = "word";
  all.append(styles, pages);
  return all;
}

export function WordView({ path }: { path: string }) {
  const scroll = useRef<HTMLDivElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const version = useVersion(path);
  const [state, setState] = useState<"wait" | "ready" | { error: string; into?: string }>("wait");

  useEffect(() => {
    let gone = false;
    void (async () => {
      const all = await wordPages(path);
      if (gone) return;
      // All at once, so that a new version takes the place of the old one
      // without an empty page between them.
      pages.current!.replaceChildren(all);
      setState("ready");
    })().catch((e) => { if (!gone) { pages.current?.replaceChildren(); setState({ error: hostErrorMessage(e), into: e instanceof NotShown ? e.into : undefined }); } });
    return () => { gone = true; };
  }, [path, version]);

  useEffect(() => {
    const el = scroll.current!;
    const fit = () => {
      const page = pages.current?.querySelector<HTMLElement>("section");
      const wide = page ? parseFloat(page.style.width) * (page.style.width.endsWith("pt") ? 4 / 3 : 1) || page.offsetWidth : 0;
      if (wide) pages.current!.style.setProperty("zoom", String(Math.min(1, (el.clientWidth - MARGIN) / wide)));
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [state]);

  return (
    <div
      className="wordv"
      ref={scroll}
      tabIndex={0}
      data-takes-keys
      role="document"
      aria-label={nameOf(path)}
      onClick={(e) => {
        const link = (e.target as Element).closest("a");
        if (!link) return;
        // It would take the whole app to that page.
        e.preventDefault();
        const to = link.getAttribute("href") ?? "";
        if (/^https?:|^mailto:/i.test(to)) void openUrl(to).catch(() => {});
        else if (to.startsWith("#")) pages.current?.querySelector(`[id="${CSS.escape(to.slice(1))}"]`)?.scrollIntoView({ block: "start" });
      }}
    >
      {state === "wait" && <p className="wordv__note">Opening {nameOf(path)}…</p>}
      {typeof state === "object" && <div className="wordv__note" role="alert"><p>{state.error}</p>{state.into && <AskForButton what={state.into} />}</div>}
      <div ref={pages} />
    </div>
  );
}

export function WordSurface({ docId }: { docId: string }) {
  const path = useDocs((s) => s.docs[docId]?.path);
  return path ? <WordView path={path} /> : null;
}
