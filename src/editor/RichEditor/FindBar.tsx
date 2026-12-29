/* The find panel under the rich page. */
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Editor } from "@tiptap/core";
import { play } from "@editor/CodeEditor/play";
import { findPanel, NO_QUERY, type FindField, type FindPanel } from "@editor/shared/text/findPanel";
import { findStep, lastSearch, replaceEvery, replaceStep, selectedText, setSearch } from "./find";

interface Props {
  editor: Editor;
  writable: boolean;
  /** Which field was asked for. A new object asks again. */
  asked: { field: FindField };
  onClose: () => void;
}

export function FindBar({ editor, writable, asked, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const panel = useRef<FindPanel | null>(null);
  const replacement = useRef("");
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const search = lastSearch(editor);
    const query = { ...NO_QUERY, search: search.text, caseSensitive: search.caseSensitive, replace: replacement.current };
    /** Shakes the field when there is no match. */
    const seek = (step: () => boolean) => () => {
      if (!step()) play(made.dom.querySelector<HTMLElement>("[name=search]")!, "is-nudged");
    };
    const made = findPanel({
      find: (q) => {
        replacement.current = q.replace;
        const now = lastSearch(editor);
        if (q.search !== now.text || q.caseSensitive !== now.caseSensitive) {
          setSearch(editor, { text: q.search, caseSensitive: q.caseSensitive }, true);
        }
      },
      next: seek(() => findStep(editor, "next")),
      previous: seek(() => findStep(editor, "previous")),
      close: () => close.current(),
      ...(writable && {
        replace: seek(() => replaceStep(editor, replacement.current)),
        replaceAll: seek(() => replaceEvery(editor, replacement.current)),
      }),
    }, query);
    panel.current = made;
    host.current!.append(made.dom);
    return () => { made.dom.remove(); };
  }, [editor, writable]);

  useLayoutEffect(() => {
    const search = lastSearch(editor);
    const text = selectedText(editor) || search.text;
    setSearch(editor, { ...search, text }, true);
    panel.current!.show({ ...NO_QUERY, search: text, caseSensitive: search.caseSensitive, replace: replacement.current });
    panel.current!.focus(asked.field);
  }, [editor, writable, asked]);

  useEffect(() => () => {
    // The editor outlives this surface, unless its document was closed.
    if (!editor.isDestroyed) setSearch(editor, lastSearch(editor), false);
  }, [editor]);

  return <div ref={host} />;
}
