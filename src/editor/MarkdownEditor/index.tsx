/* ============================================================
   sparkBook · src/editor/MarkdownEditor/index.tsx
   Markdown surface — toolbar + CodeMirror 6 editor + live
   preview pane.  The preview is built from the same raw text
   the editor holds, rendered with a tiny built-in md→html
   pipeline (we keep it self-contained instead of pulling in
   remark to keep the renderer bundle slim).
   Also answers the Edit / Selection menu events, the block
   format commands, and View → Toggle Word Wrap / Preview.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorView, keymap, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment, type TransactionSpec } from "@codemirror/state";
import { defaultKeymap, historyKeymap, indentWithTab, isolateHistory, redo, undo } from "@codemirror/commands";
import { commonmarkLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching, HighlightStyle, syntaxTree } from "@codemirror/language";
import { tagExtension } from "../CodeEditor/highlightBridge";
import { listMarker, markdownWithCode } from "../CodeEditor/languages";
import { useDocs } from "@store/documents";
import { useTheme } from "@theme/ThemeProvider";
import { Button } from "@ui/Button";
import { motion } from "@motion/index";
import { fencedCode } from "./fences";
import { Preview } from "./Preview";
import "../editor.css";
import "./MarkdownEditor.css";
import { useWidthSteps } from "@ui/useWidthSteps";
import { LINK_TITLE, withKey } from "@editor/shared/text/keys";
import { caretStays, onRevealRequest, restoreViewState, trackScroll } from "@editor/CodeEditor/viewState";
import { bindEditEvents, findKeymap, findPanels } from "@editor/CodeEditor/editEvents";
import { documentText } from "@editor/shared/text/documentText";
import { editorSettings, toggleWordWrap } from "@editor/shared/text/editorSettings";
import { useFileDrop } from "@editor/shared/text/fileDrop";
import { useKept } from "@editor/shared/kept";
import { followLink } from "@editor/shared/text/followLink";
import { isPicture } from "@editor/shared/text/pictures";
import type { UndoWay } from "@editor/SvgEditor/undoKeys";
import { bringing } from "./bring";
import { addDivider, linesOf, standsIn, toggleCodeBlock, toggleInline, toggleLines } from "./format";

/** The keys the Format menu shows. */
const FORMAT_KEYS: Record<string, string> = {
  "Mod-b": "bold",
  "Mod-i": "italic",
  "Mod-e": "inlineCode",
  "Mod-k": "link",
  "Mod-[": "headingPromote",
  "Mod-]": "headingDemote",
  "Mod-Shift-8": "listBullet",
  "Mod-Shift-7": "listNumber",
  "Mod-Shift-.": "quote",
};

/** Route a key binding through the same event the Format menu sends. */
function formatEvent(kind: string): boolean {
  window.dispatchEvent(new CustomEvent(`spark:md:format:${kind}`));
  return true;
}

/** Where the stylesheet makes the toolbar roomier, in pixels. */
const STEPS = [540, 660] as const;

export function MarkdownEditor({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const setCursor = useDocs((s) => s.setCursor);
  const setScroll = useDocs((s) => s.setScroll);
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useWidthSteps(rootRef, STEPS);
  const [bring] = useState(() => bringing(docId));
  useFileDrop(rootRef, (path, at) => {
    if (!viewRef.current || !isPicture(path)) return false;
    bring.addFile(viewRef.current, path, at);
    return true;
  });
  const [preview, setPreview] = useKept(docId, "preview", true);
  /** The preview slides in when it is asked for, and not with every tab. */
  const toggled = useRef(false);
  const togglePreview = useCallback(() => {
    toggled.current = true;
    setPreview((v) => !v);
  }, [setPreview]);
  /** What the caret is in, as `standsIn` says it. */
  const [caretIn, setCaretIn] = useState("");
  const { isDark } = useTheme();
  const themeComp = useRef(new Compartment()).current;

  /* Persisted caret and scroll, read through a ref so the build effect
     below stays keyed on docId alone. */
  const restoreRef = useRef({ cursor: doc?.cursor, scrollTop: doc?.scrollTop });
  restoreRef.current = { cursor: doc?.cursor, scrollTop: doc?.scrollTop };

  useEffect(() => {
    if (!ref.current || !doc) return;
    const text = documentText(docId);
    const state = EditorState.create({
      doc: text.doc,
      extensions: [
        editorSettings(docId),
        text.extensions,
        findPanels,
        caretStays,
        bring.extension,
        highlightActiveLine(),
        bracketMatching(),
        markdownWithCode(doc.raw.length),
        fencedCode,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        syntaxHighlighting(HighlightStyle.define([
          { tag: tagExtension.heading, color: "var(--syn-keyword)", fontWeight: "700" },
          { tag: tagExtension.emphasis, color: "var(--syn-tag)", fontStyle: "italic" },
          { tag: tagExtension.strong, color: "var(--syn-func)", fontWeight: "700" },
          { tag: tagExtension.link, color: "var(--syn-keyword)", textDecoration: "underline" },
          { tag: tagExtension.url, color: "var(--syn-keyword)" },
          { tag: tagExtension.monospace, color: "var(--syn-string)", fontFamily: "var(--font-code)" },
          { tag: tagExtension.quote, color: "var(--syn-muted)", fontStyle: "italic" },
          { tag: tagExtension.meta, color: "var(--syn-comment)" },
          { tag: listMarker, color: "var(--syn-func)" },
        ], { scope: commonmarkLanguage })),
        keymap.of([
          // Ahead of defaultKeymap, which has other uses for some of them:
          // Mod-i selects the syntax around the caret, Mod-[ indents.
          ...Object.entries(FORMAT_KEYS).map(([key, kind]) => ({ key, run: () => formatEvent(kind) })),
          ...defaultKeymap,
          ...historyKeymap,
          ...findKeymap,
          indentWithTab,
        ]),
        themeComp.of(EditorView.theme({}, { dark: isDark })),
        EditorView.updateListener.of((v) => {
          if (v.selectionSet || v.docChanged) {
            const pos = v.state.selection.main.head;
            const ln = v.state.doc.lineAt(pos);
            setCursor(docId, { line: ln.number, col: pos - ln.from + 1 });
          }
          if (v.selectionSet || syntaxTree(v.startState) !== syntaxTree(v.state)) setCaretIn(standsIn(v.state));
        }),
      ],
    });
    const v = new EditorView({ state, parent: ref.current });
    viewRef.current = v;
    setCaretIn(standsIn(v.state));
    const cancelRestore = restoreViewState(v, restoreRef.current.cursor, restoreRef.current.scrollTop, docId);
    const stopTracking = trackScroll(v, docId, (top) => setScroll(docId, top));
    const stopReveal = onRevealRequest(docId, () => viewRef.current);
    return () => {
      cancelRestore();
      stopTracking();
      stopReveal();
      v.destroy();
      viewRef.current = null;
    };
  }, [docId]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({ effects: themeComp.reconfigure(EditorView.theme({}, { dark: isDark })) });
  }, [isDark]);

  const insert = useCallback((left: string, right = "") => {
    const v = viewRef.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    const sel = v.state.sliceDoc(from, to);
    v.dispatch({ changes: { from, to, insert: `${left}${sel}${right}` }, selection: { anchor: from + left.length, head: from + left.length + sel.length } });
    v.focus();
  }, []);

  /** Runs one of format.ts and gives the text the focus back. */
  const format = useCallback((change: (state: EditorState) => TransactionSpec) => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch(change(v.state), { scrollIntoView: true, userEvent: "input" });
    v.focus();
  }, []);

  const tick = useCallback((line: number, on: boolean) => {
    const v = viewRef.current;
    if (!v || line >= v.state.doc.lines) return false;
    const { from, text } = v.state.doc.line(line + 1);
    const m = /^(?:\s|>|(?:[-*+]|\d{1,9}[.)])(?=\s))*\[([ xX])\](?=\s|$)/.exec(text);
    if (!m || (m[1] !== " ") === on) return false;
    const at = from + m[0].length - 2;
    v.dispatch({ changes: { from: at, to: at + 1, insert: on ? "x" : " " }, annotations: isolateHistory.of("full") });
    return true;
  }, []);

  const undoTick = useCallback((way: UndoWay) => {
    if (viewRef.current) (way === "undo" ? undo : redo)(viewRef.current);
  }, []);

  /* Gives every line the selection touches the heading level `next` makes
     of its own, 0 being a paragraph. Blank lines are left alone when there
     are others. */
  const setHeading = useCallback((next: (level: number) => number) => {
    const v = viewRef.current;
    if (!v) return;
    const changes: { from: number; to: number; insert: string }[] = [];
    for (const line of linesOf(v.state)) {
      const m = /^(#{1,6})[ \t]+/.exec(line.text);
      const level = m ? m[1].length : 0;
      const wanted = Math.max(0, Math.min(6, next(level)));
      if (wanted === level) continue;
      changes.push({
        from: line.from,
        to: line.from + (m ? m[0].length : 0),
        insert: wanted ? `${"#".repeat(wanted)} ` : "",
      });
    }
    // With the caret at the line's start, it goes after the mark.
    const set = v.state.changes(changes);
    if (changes.length) v.dispatch({ changes: set, selection: v.state.selection.map(set, 1) });
    v.focus();
  }, []);

  useEffect(() => {
    const onBold = () => format((s) => toggleInline(s, "bold"));
    const onItalic = () => format((s) => toggleInline(s, "italic"));
    const onInlineCode = () => format((s) => toggleInline(s, "inlineCode"));
    const onLink = () => insert("[", "](https://)");
    window.addEventListener("spark:md:format:bold", onBold);
    window.addEventListener("spark:md:format:italic", onItalic);
    window.addEventListener("spark:md:format:inlineCode", onInlineCode);
    window.addEventListener("spark:md:format:link", onLink);
    return () => {
      window.removeEventListener("spark:md:format:bold", onBold);
      window.removeEventListener("spark:md:format:italic", onItalic);
      window.removeEventListener("spark:md:format:inlineCode", onInlineCode);
      window.removeEventListener("spark:md:format:link", onLink);
    };
  }, [insert, format]);

  /* Block formats from the Format menu, via the toolbar's helpers. */
  useEffect(() => {
    const onPromote = () => setHeading((level) => level - 1);
    const onDemote = () => setHeading((level) => level + 1);
    const onBullet = () => format((s) => toggleLines(s, "listBullet"));
    const onNumber = () => format((s) => toggleLines(s, "listNumber"));
    const onQuote = () => format((s) => toggleLines(s, "quote"));
    window.addEventListener("spark:md:format:headingPromote", onPromote);
    window.addEventListener("spark:md:format:headingDemote", onDemote);
    window.addEventListener("spark:md:format:listBullet", onBullet);
    window.addEventListener("spark:md:format:listNumber", onNumber);
    window.addEventListener("spark:md:format:quote", onQuote);
    return () => {
      window.removeEventListener("spark:md:format:headingPromote", onPromote);
      window.removeEventListener("spark:md:format:headingDemote", onDemote);
      window.removeEventListener("spark:md:format:listBullet", onBullet);
      window.removeEventListener("spark:md:format:listNumber", onNumber);
      window.removeEventListener("spark:md:format:quote", onQuote);
    };
  }, [setHeading, format]);

  /* View → Toggle Word Wrap / Toggle Preview. */
  useEffect(() => {
    const onWrap = () => { if (viewRef.current) toggleWordWrap(viewRef.current, docId); };
    window.addEventListener("spark:view:toggleWordWrap", onWrap);
    window.addEventListener("spark:view:togglePreview", togglePreview);
    return () => {
      window.removeEventListener("spark:view:toggleWordWrap", onWrap);
      window.removeEventListener("spark:view:togglePreview", togglePreview);
    };
  }, [docId, togglePreview]);

  /* Edit / Selection menu events. */
  useEffect(() => bindEditEvents(() => viewRef.current), []);

  /** For a button that is on while the caret is in what it makes. */
  const toggle = (name: string) => ({ size: "sm", variant: "ghost", "aria-pressed": caretIn.includes(` ${name} `) }) as const;

  return (
    <div ref={rootRef} className={`md-editor ${preview ? "md-editor--with-preview" : ""}`}>
      <div className="md-editor__toolbar" role="toolbar" aria-label="Markdown formatting">
        <Button {...toggle("h1")} icon="h1" onClick={() => setHeading((level) => (level === 1 ? 0 : 1))} title="Heading 1" />
        <Button {...toggle("h2")} icon="h2" onClick={() => setHeading((level) => (level === 2 ? 0 : 2))} title="Heading 2" />
        <Button {...toggle("h3")} icon="h3" onClick={() => setHeading((level) => (level === 3 ? 0 : 3))} title="Heading 3" />
        <span className="md-editor__divider" />
        <Button {...toggle("bold")} icon="bold" onClick={() => format((s) => toggleInline(s, "bold"))} title={withKey("Bold", "B")} />
        <Button {...toggle("italic")} icon="italic" onClick={() => format((s) => toggleInline(s, "italic"))} title={withKey("Italic", "I")} />
        <Button {...toggle("inlineCode")} icon="code" onClick={() => format((s) => toggleInline(s, "inlineCode"))} title={withKey("Inline code", "E")} />
        <Button size="sm" variant="ghost" icon="link" onClick={() => insert("[", "](https://)")} title={LINK_TITLE} />
        <span className="md-editor__divider" />
        <Button {...toggle("listBullet")} icon="list-ul" onClick={() => format((s) => toggleLines(s, "listBullet"))} title={withKey("Bulleted list", "Shift+8")} />
        <Button {...toggle("listNumber")} icon="list-ol" onClick={() => format((s) => toggleLines(s, "listNumber"))} title={withKey("Numbered list", "Shift+7")} />
        <Button {...toggle("task")} icon="checklist" onClick={() => format((s) => toggleLines(s, "task"))} title="Task list" />
        <Button {...toggle("quote")} icon="quote" onClick={() => format((s) => toggleLines(s, "quote"))} title={withKey("Quote", "Shift+.")} />
        <Button {...toggle("codeBlock")} icon="code-block" onClick={() => format(toggleCodeBlock)} title="Code block" />
        <Button size="sm" variant="ghost" icon="image" onClick={() => insert("![", "](https://)")} title="Picture" />
        <Button size="sm" variant="ghost" icon="divider" onClick={() => format(addDivider)} title="Divider" />
        <span className="md-editor__spacer" />
        <Button
          size="sm"
          variant={preview ? "secondary" : "ghost"}
          icon="split"
          className="md-editor__toggle"
          title={preview ? "Hide preview" : "Show preview"}
          onClick={togglePreview}
        >
          {preview ? "Hide preview" : "Show preview"}
        </Button>
      </div>

      <div className="md-editor__split">
        <div ref={ref} className="editor editor--md" />
        {preview && (
          <motion.div
            className="md-editor__preview"
            initial={toggled.current && { opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18, ease: [0.2, 0.6, 0.3, 1] }}
            onClick={(e) => followLink(e, doc?.path ?? null)}
            onAuxClick={(e) => followLink(e, doc?.path ?? null)}
          >
            <Preview docId={docId} raw={doc?.raw ?? ""} docPath={doc?.path ?? null} onTick={tick} onUndo={undoTick} />
          </motion.div>
        )}
      </div>
    </div>
  );
}
