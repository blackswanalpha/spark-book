/* ============================================================
   sparkBook · src/editor/SvgEditor/SourcePane.tsx
   The file's text, beside its drawing.
   ============================================================ */
import { useEffect, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap } from "@codemirror/view";
import { defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, bracketMatching, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { html } from "@codemirror/lang-html";
import { useTheme } from "@theme/ThemeProvider";
import { tagExtension } from "../CodeEditor/highlightBridge";
import { documentText } from "../shared/text/documentText";
import { editorSettings, toggleWordWrap } from "../shared/text/editorSettings";

export function SourcePane({ docId }: { docId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment()).current;
  const { isDark } = useTheme();

  useEffect(() => {
    if (!ref.current) return;
    const text = documentText(docId);
    const view = new EditorView({
      parent: ref.current,
      state: EditorState.create({
        doc: text.doc,
        extensions: [
          editorSettings(docId),
          text.extensions,
          highlightActiveLine(),
          bracketMatching(),
          html(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          syntaxHighlighting(HighlightStyle.define([
            { tag: tagExtension.tagName, color: "var(--syn-tag)" },
            { tag: tagExtension.attributeName, color: "var(--syn-attr)" },
            { tag: tagExtension.string, color: "var(--syn-string)" },
            { tag: tagExtension.comment, color: "var(--syn-comment)", fontStyle: "italic" },
          ])),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          themeComp.of(EditorView.theme({}, { dark: isDark })),
        ],
      }),
    });
    viewRef.current = view;
    const onWrap = () => toggleWordWrap(view, docId);
    window.addEventListener("spark:view:toggleWordWrap", onWrap);
    return () => {
      window.removeEventListener("spark:view:toggleWordWrap", onWrap);
      view.destroy();
      viewRef.current = null;
    };
    // The theme has its own effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId]);

  /* The compartment holds the theme the pane was opened with. Without
     this, CodeMirror would keep its selection and gutter colours. */
  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeComp.reconfigure(EditorView.theme({}, { dark: isDark })) });
  }, [isDark, themeComp]);

  return <div ref={ref} className="svg-editor__source editor editor--code" aria-label="SVG source" />;
}
