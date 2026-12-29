/* ============================================================
   sparkBook · src/editor/RichEditor/index.tsx
   TipTap-based rich-text surface. Headless, schema-driven.
   Now includes a top toolbar, a slash-menu block-type picker,
   an inline link editor, and listeners for the global format,
   word-wrap, and Select All command events.
   ============================================================ */
import { EditorContent, BubbleMenu, useEditorState, type BubbleMenuProps } from "@tiptap/react";
import { posToDOMRect, type Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { Icon } from "@ui/Icon";
import { Button } from "@ui/Button";
import { Input } from "@ui/Input";
import { Popover, PopoverAnchor, PopoverContent } from "@ui/Popover";
import "../editor.css";
import "@editor/shared/text/tasks.css";
import "./RichEditor.css";
import { selectPage, selectsPage } from "@editor/CodeEditor/selectPage";
import { restoreElementScroll, trackElementScroll } from "@editor/CodeEditor/viewState";
import { useFileDrop } from "@editor/shared/text/fileDrop";
import { followLink } from "@editor/shared/text/followLink";
import { LINK_TITLE, withKey } from "@editor/shared/text/keys";
import { onHistoryCommand } from "@editor/shared/text/historyCommand";
import { isPicture } from "@editor/shared/text/pictures";
import { findKey, type FindField } from "@editor/shared/text/findPanel";
import { FindBar } from "./FindBar";
import { findStep } from "./find";
import { holdSession, refusePicture, richSession } from "./session";

/* ----------------------------------------------------------------
   Slash menu definition. A flat list of block transforms the
   user can apply from an empty paragraph.
   ---------------------------------------------------------------- */
type SlashItem = {
  id: string;
  label: string;
  icon: string;
  apply: (e: Editor) => void;
  isActive?: (e: Editor) => boolean;
};

const SLASH_ITEMS: SlashItem[] = [
  {
    id: "h1",
    label: "Heading 1",
    icon: "h1",
    apply: (e) => e?.chain().focus().toggleHeading({ level: 1 }).run(),
    isActive: (e) => !!e?.isActive("heading", { level: 1 }),
  },
  {
    id: "h2",
    label: "Heading 2",
    icon: "h2",
    apply: (e) => e?.chain().focus().toggleHeading({ level: 2 }).run(),
    isActive: (e) => !!e?.isActive("heading", { level: 2 }),
  },
  {
    id: "h3",
    label: "Heading 3",
    icon: "h3",
    apply: (e) => e?.chain().focus().toggleHeading({ level: 3 }).run(),
    isActive: (e) => !!e?.isActive("heading", { level: 3 }),
  },
  {
    id: "text",
    label: "Text",
    icon: "text",
    apply: (e) => e?.chain().focus().setParagraph().run(),
  },
  {
    id: "ul",
    label: "Bulleted list",
    icon: "list-ul",
    apply: (e) => e?.chain().focus().toggleBulletList().run(),
    isActive: (e) => !!e?.isActive("bulletList"),
  },
  {
    id: "ol",
    label: "Numbered list",
    icon: "list-ol",
    apply: (e) => e?.chain().focus().toggleOrderedList().run(),
    isActive: (e) => !!e?.isActive("orderedList"),
  },
  {
    id: "quote",
    label: "Quote",
    icon: "quote",
    apply: (e) => e?.chain().focus().toggleBlockquote().run(),
    isActive: (e) => !!e?.isActive("blockquote"),
  },
  {
    id: "code",
    label: "Code block",
    icon: "code-block",
    apply: (e) => e?.chain().focus().toggleCodeBlock().run(),
    isActive: (e) => !!e?.isActive("codeBlock"),
  },
  {
    id: "divider",
    label: "Divider",
    icon: "divider",
    apply: (e) => e?.chain().focus().setHorizontalRule().run(),
  },
];

/** Where the bubble menu goes: above the selection, or below it when that
    would cover the toolbar. */
const BUBBLE: BubbleMenuProps["tippyOptions"] = {
  onShow(menu) {
    // The reference is the page that scrolls.
    menu.setProps({ popperOptions: { modifiers: [{ name: "flip", options: { boundary: menu.reference as Element } }] } });
  },
};

/** Pixels the slash menu may take. */
const SLASH_HEIGHT = 320;

export function RichEditor({ docId }: { docId: string }) {
  const doc = useDocs((s) => s.docs[docId]);
  const setScroll = useDocs((s) => s.setScroll);
  const setMode = useDocs((s) => s.setMode);
  const [session] = useState(() => richSession(docId));
  const { editor, load, writable } = session;
  // The toolbar and the notice read the editor directly.
  useEditorState({ editor, selector: ({ transactionNumber }) => transactionNumber });
  useEffect(() => holdSession(docId, session), [docId, session]);
  useEffect(() => {
    if (doc) session.adopt(doc.path ?? doc.name, doc.raw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, doc?.raw]);
  useEffect(() => onHistoryCommand(docId, (what) => {
    if (!session.writable) return false;
    editor.commands[what]();
    return true;
  }), [docId, session, editor]);

  // Local UI state
  const [slashOpen, setSlashOpen] = useState(false);
  /** The line with the "/". */
  const [slashPos, setSlashPos] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [wrapped, setWrapped] = useState(false);
  const [finding, setFinding] = useState<{ field: FindField } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  useFileDrop(containerRef, (path) => {
    if (!session.writable || !isPicture(path)) return false;
    refusePicture();
    return true;
  });
  const selectionRef = useRef({
    // The field is placed once more while it closes with the document.
    getBoundingClientRect: () => editor.isDestroyed ? new DOMRect() : posToDOMRect(editor.view, editor.state.selection.from, editor.state.selection.to),
  });

  /* Persisted scroll offset, read through a ref so the effect below is
     keyed on docId alone rather than re-running on every keystroke. */
  const scrollRef = useRef(doc?.scrollTop);
  scrollRef.current = doc?.scrollTop;

  /* Restore and then track the offset of the element that actually
     scrolls — .editor, which EditorContent carries. It only exists once
     the editor has mounted, hence the editor dependency. */
  useEffect(() => {
    const el = containerRef.current?.querySelector<HTMLElement>(".editor--rich");
    if (!el) return;
    const cancelRestore = restoreElementScroll(el, scrollRef.current);
    const stopTracking = trackElementScroll(el, (top) => setScroll(docId, top));
    return () => {
      cancelRestore();
      stopTracking();
    };
  }, [editor, docId, setScroll]);

  /* ----------------------------------------------------------------
     Slash menu: detect a `/` typed at the start of an empty block
     and position the picker near the cursor.
     ---------------------------------------------------------------- */
  useEffect(() => {
    const root = editor.view.dom as HTMLElement;
    const onKey = (event: KeyboardEvent): void => {
      // Close on Esc
      if (event.key === "Escape" && slashOpen) {
        event.preventDefault();
        setSlashOpen(false);
        return;
      }
      // Enter / arrows only matter when the menu is open. While text is
      // being composed they belong to the input method.
      if (!slashOpen || event.isComposing) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIdx((i) => (i + 1) % SLASH_ITEMS.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIdx((i) => (i - 1 + SLASH_ITEMS.length) % SLASH_ITEMS.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const item = SLASH_ITEMS[activeIdx];
        if (item) {
          // Remove the typed "/" before applying the transform
          const { from } = editor.state.selection;
          editor.chain().focus().deleteRange({ from: from - 1, to: from }).run();
          item.apply(editor);
        }
        setSlashOpen(false);
      }
    };
    const onInput = (): void => {
      const { $from } = editor.state.selection;
      const parent = $from.parent;
      const text = parent.textContent;
      // Only show on a freshly-typed "/" at the start of an empty-ish block
      if (parent.type.name !== "paragraph" && parent.type.name !== "heading") {
        setSlashOpen(false);
        return;
      }
      if (text === "/") {
        const coords = editor.view.coordsAtPos(editor.state.selection.from);
        setSlashPos({ x: coords.left, top: coords.top, bottom: coords.bottom });
        setActiveIdx(0);
        setSlashOpen(true);
      } else {
        // More was typed: a path, or a comment.
        setSlashOpen(false);
      }
    };
    // Enter takes the character before the caret for the "/".
    const onMove = (): void => {
      const { $from, empty } = editor.state.selection;
      if (!empty || $from.parentOffset !== 1 || $from.parent.textContent !== "/") setSlashOpen(false);
    };
    const onBlur = (): void => {
      // Defer so click-on-item still registers
      setTimeout(() => setSlashOpen(false), 120);
    };

    // Before the editor, which would split the line at Enter first.
    root.addEventListener("keydown", onKey, true);
    root.addEventListener("input", onInput);
    root.addEventListener("blur", onBlur);
    editor.on("selectionUpdate", onMove);
    return () => {
      editor.off("selectionUpdate", onMove);
      root.removeEventListener("keydown", onKey, true);
      root.removeEventListener("input", onInput);
      root.removeEventListener("blur", onBlur);
    };
  }, [editor, slashOpen, activeIdx]);

  /* ----------------------------------------------------------------
     Click outside closes the slash menu
     ---------------------------------------------------------------- */
  useEffect(() => {
    if (!slashOpen) return;
    const onDown = (e: MouseEvent): void => {
      const root = containerRef.current;
      if (!root) return;
      if (e.target instanceof Node && !root.contains(e.target)) {
        setSlashOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [slashOpen]);

  /* ----------------------------------------------------------------
     Global format events — wired by the command palette / shortcuts
     ---------------------------------------------------------------- */
  useEffect(() => {
    // The commands would change the page on the screen and not the file.
    if (!writable) return;
    const onBold = () => editor.chain().focus().toggleBold().run();
    const onItalic = () => editor.chain().focus().toggleItalic().run();
    const onCode = () => editor.chain().focus().toggleCode().run();
    const onLink = () => openLinkEditor();
    window.addEventListener("spark:rich:format:bold", onBold);
    window.addEventListener("spark:rich:format:italic", onItalic);
    window.addEventListener("spark:rich:format:inlineCode", onCode);
    window.addEventListener("spark:rich:format:link", onLink);
    return () => {
      window.removeEventListener("spark:rich:format:bold", onBold);
      window.removeEventListener("spark:rich:format:italic", onItalic);
      window.removeEventListener("spark:rich:format:inlineCode", onCode);
      window.removeEventListener("spark:rich:format:link", onLink);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, writable]);

  /* ----------------------------------------------------------------
     Block formats, then Select All. Promote/demote step the heading level
     the same way the markdown surface does: promote lowers the level
     number (H1 falls back to a paragraph), demote raises it up to H6.
     ---------------------------------------------------------------- */
  useEffect(() => {
    if (!writable) return;
    const shiftHeading = (delta: 1 | -1) => {
      const cur = editor.isActive("heading") ? (editor.getAttributes("heading").level as number) : 0;
      const next = Math.max(0, Math.min(6, cur + delta));
      if (next === cur) return;
      if (next === 0) editor.chain().focus().setParagraph().run();
      else editor.chain().focus().setHeading({ level: next as 1 | 2 | 3 | 4 | 5 | 6 }).run();
    };
    const onPromote = () => shiftHeading(-1);
    const onDemote = () => shiftHeading(1);
    const onBullet = () => editor.chain().focus().toggleBulletList().run();
    const onNumber = () => editor.chain().focus().toggleOrderedList().run();
    const onQuote = () => editor.chain().focus().toggleBlockquote().run();
    window.addEventListener("spark:rich:format:headingPromote", onPromote);
    window.addEventListener("spark:rich:format:headingDemote", onDemote);
    window.addEventListener("spark:rich:format:listBullet", onBullet);
    window.addEventListener("spark:rich:format:listNumber", onNumber);
    window.addEventListener("spark:rich:format:quote", onQuote);
    return () => {
      window.removeEventListener("spark:rich:format:headingPromote", onPromote);
      window.removeEventListener("spark:rich:format:headingDemote", onDemote);
      window.removeEventListener("spark:rich:format:listBullet", onBullet);
      window.removeEventListener("spark:rich:format:listNumber", onNumber);
      window.removeEventListener("spark:rich:format:quote", onQuote);
    };
  }, [editor, writable]);
  useEffect(() => {
    const onSelectAll = () => {
      if (writable) editor.chain().focus().selectAll().run();
      else selectPage(editor.view.dom);
    };
    window.addEventListener("spark:selection:selectAll", onSelectAll);
    // The editor hears no key while it is read-only.
    const stop = writable ? undefined : selectsPage(containerRef.current!, editor.view.dom);
    return () => {
      window.removeEventListener("spark:selection:selectAll", onSelectAll);
      stop?.();
    };
  }, [editor, writable]);

  /* ----------------------------------------------------------------
     Word-wrap toggle (view.toggleWordWrap command)
     ---------------------------------------------------------------- */
  useEffect(() => {
    const onToggle = () => setWrapped((w) => !w);
    window.addEventListener("spark:view:toggleWordWrap", onToggle);
    return () => window.removeEventListener("spark:view:toggleWordWrap", onToggle);
  }, []);

  /* ----------------------------------------------------------------
     Link editor
     ---------------------------------------------------------------- */
  const openLinkEditor = useCallback(() => {
    const prev = (editor.getAttributes("link").href as string | undefined) ?? "";
    setLinkHref(prev);
    setLinkOpen(true);
  }, [editor]);

  const applyLink = useCallback((typed: string) => {
    const href = typed.trim();
    if (href === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLinkOpen(false);
  }, [editor]);

  /* ----------------------------------------------------------------
     Find and replace. The keys are heard here and not by the editor,
     which ignores them all while it is read-only.
     ---------------------------------------------------------------- */
  const shown = load.format !== null && !load.tooLarge;
  const closeFind = () => {
    if (containerRef.current?.querySelector(".find")?.contains(document.activeElement)) {
      editor.view.dom.focus({ preventScroll: true });
    }
    setFinding(null);
  };
  const onFindKey = (e: React.KeyboardEvent) => {
    const does = e.defaultPrevented || !shown ? null : findKey(e.nativeEvent);
    if (!does || (does === "close" && !finding)) return;
    e.preventDefault();
    if (does === "close") closeFind();
    else if (does === "find") setFinding({ field: "search" });
    else if (does === "replace") setFinding({ field: "replace" });
    else if (!findStep(editor, does)) setFinding({ field: "search" });
  };
  useEffect(() => {
    if (!shown) return;
    const onFind = () => setFinding({ field: "search" });
    const onReplace = () => setFinding({ field: "replace" });
    window.addEventListener("spark:edit:find", onFind);
    window.addEventListener("spark:edit:replace", onReplace);
    return () => {
      window.removeEventListener("spark:edit:find", onFind);
      window.removeEventListener("spark:edit:replace", onReplace);
    };
  }, [shown]);

  const sourceLabel = load.format === null ? "Code" : load.format === "html" ? "HTML" : "Markdown";

  /* While editing, a click on a link only places the caret. */
  const openLink = (e: React.MouseEvent) => {
    if (!writable) followLink(e, doc?.path ?? null);
  };

  const slashStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!slashPos) return undefined;
    const { x, top, bottom } = slashPos;
    const below = window.innerHeight - bottom;
    // Above the line near the bottom of the window, where it would be cut off.
    const above = below < SLASH_HEIGHT && top > below;
    return {
      left: x,
      transformOrigin: above ? "0 100%" : "0 0",
      ...(above ? { bottom: window.innerHeight - top + 4 } : { top: bottom + 4 }),
      maxHeight: Math.min(SLASH_HEIGHT, (above ? top : below) - 8),
    };
  }, [slashPos]);

  /** Says whether the button's format is on where the caret is. */
  const stands = (name: string, attributes?: object) => ({ "aria-pressed": editor.isActive(name, attributes) });

  return (
    <div
      ref={containerRef}
      className={["rich-editor", wrapped ? "rich-editor--wrap" : ""].filter(Boolean).join(" ")}
      onKeyDown={onFindKey}
    >
      {/* ---- Top toolbar -------------------------------------- */}
      {writable && (
        <div className="rich-toolbar" role="toolbar" aria-label="Rich text formatting">
          <Button size="sm" variant="ghost" icon="h1" {...stands("heading", { level: 1 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            title="Heading 1" />
          <Button size="sm" variant="ghost" icon="h2" {...stands("heading", { level: 2 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            title="Heading 2" />
          <Button size="sm" variant="ghost" icon="h3" {...stands("heading", { level: 3 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            title="Heading 3" />
          <span className="rich-toolbar__divider" />
          <Button size="sm" variant="ghost" icon="bold" {...stands("bold")}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title={withKey("Bold", "B")} />
          <Button size="sm" variant="ghost" icon="italic" {...stands("italic")}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title={withKey("Italic", "I")} />
          <Button size="sm" variant="ghost" icon="code" {...stands("code")}
            onClick={() => editor.chain().focus().toggleCode().run()}
            title={withKey("Inline code", "E")} />
          <Button size="sm" variant="ghost" icon="link" {...stands("link")}
            onClick={openLinkEditor}
            title={LINK_TITLE} />
          <span className="rich-toolbar__divider" />
          <Button size="sm" variant="ghost" icon="list-ul" {...stands("bulletList")}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title={withKey("Bulleted list", "Shift+8")} />
          <Button size="sm" variant="ghost" icon="list-ol" {...stands("orderedList")}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title={withKey("Numbered list", "Shift+7")} />
          <Button size="sm" variant="ghost" icon="quote" {...stands("blockquote")}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            title={withKey("Quote", "Shift+.")} />
          <Button size="sm" variant="ghost" icon="code-block" {...stands("codeBlock")}
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            title="Code block" />
          <Button size="sm" variant="ghost" icon="divider"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
            title="Divider" />
        </div>
      )}

      {/* ---- Bubble menu ------------------------------------- */}
      {editor && (
        <BubbleMenu editor={editor} tippyOptions={BUBBLE}>
          <div className="rich-bubble">
            <button
              className={`rich-bubble__btn ${editor.isActive("bold") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleBold().run()}
              aria-label="Bold"
            ><Icon name="bold" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("italic") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleItalic().run()}
              aria-label="Italic"
            ><Icon name="italic" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("code") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleCode().run()}
              aria-label="Inline code"
            ><Icon name="code" size={14} /></button>
            <span className="rich-bubble__sep" />
            <button
              className={`rich-bubble__btn ${editor.isActive("heading", { level: 1 }) ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              aria-label="Heading 1"
            ><Icon name="h1" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("heading", { level: 2 }) ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              aria-label="Heading 2"
            ><Icon name="h2" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("blockquote") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              aria-label="Blockquote"
            ><Icon name="quote" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("bulletList") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              aria-label="Bulleted list"
            ><Icon name="list-ul" size={14} /></button>
            <button
              className={`rich-bubble__btn ${editor.isActive("orderedList") ? "is-active" : ""}`}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              aria-label="Numbered list"
            ><Icon name="list-ol" size={14} /></button>
            <span className="rich-bubble__sep" />
            <button
              className={`rich-bubble__btn ${editor.isActive("link") ? "is-active" : ""}`}
              onClick={openLinkEditor}
              aria-label="Link"
            ><Icon name="link" size={14} /></button>
          </div>
        </BubbleMenu>
      )}

      {/* ---- Link popover, under the selection. With no anchor it
          is placed above the window, where it cannot be clicked. ---- */}
      <Popover open={linkOpen} onOpenChange={setLinkOpen}>
        <PopoverAnchor virtualRef={selectionRef} />
        <PopoverContent
          className="rich-linkpop"
          side="bottom"
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <Input
            className="rich-linkpop__field"
            inputSize="sm"
            leadingIcon="link"
            placeholder="https://…"
            value={linkHref}
            onChange={(e) => setLinkHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink(linkHref);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setLinkOpen(false);
              }
            }}
            autoFocus
          />
          <button
            type="button"
            className="rich-linkpop__btn rich-linkpop__btn--danger"
            title="Remove link"
            onClick={() => applyLink("")}
          >
            <Icon name="close" size={12} />
          </button>
        </PopoverContent>
      </Popover>

      {/* ---- Why this file cannot be edited here ------------- */}
      {(load.format === null || load.readOnlyReason || load.normalises) && (
        <div
          className={`rich-notice${load.format === null || load.readOnlyReason ? " rich-notice--blocked" : ""}`}
          role="status"
        >
          <Icon name={load.format === null || load.readOnlyReason ? "lock" : "alert"} size={14} />
          <span className="rich-notice__text">
            {load.format === null
              ? "Rich text edits Markdown and HTML files. Switch to Code to edit this one."
              : load.tooLarge
                ? `This file is too large for rich text. Switch to ${sourceLabel} to edit it.`
              : load.readOnlyReason
                ? `${load.readOnlyReason} Rich text cannot keep that, so this view is read-only. Switch to ${sourceLabel} to edit.`
                : load.format === "html"
                  ? "Edits here are saved as plain HTML. Line breaks and indentation between tags are rewritten."
                  : "Edits here are saved as Markdown. Some formatting, such as list markers and heading style, is rewritten."}
          </span>
          {(load.format === null || load.readOnlyReason) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMode(docId, load.format ?? "code")}
            >
              Switch to {sourceLabel}
            </Button>
          )}
        </div>
      )}

      {/* ---- Surface ----------------------------------------- */}
      {shown && (
        <EditorContent
          editor={editor}
          className="editor editor--rich"
          onClick={openLink}
          onAuxClick={openLink}
        />
      )}

      {shown && finding && <FindBar editor={editor} writable={writable} asked={finding} onClose={closeFind} />}

      {/* ---- Slash menu -------------------------------------- */}
      {slashOpen && slashStyle && (
        <div
          className="rich-slash"
          style={slashStyle}
          role="listbox"
          aria-label="Block type"
          onMouseDown={(e) => e.preventDefault()}
        >
          {SLASH_ITEMS.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              className={["rich-slash__item", i === activeIdx ? "is-active" : ""].filter(Boolean).join(" ")}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => {
                const { from } = editor.state.selection;
                editor.chain().focus().deleteRange({ from: from - 1, to: from }).run();
                item.apply(editor);
                setSlashOpen(false);
              }}
            >
              <span className="rich-slash__icon"><Icon name={item.icon} size={14} /></span>
              <span className="rich-slash__label">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
