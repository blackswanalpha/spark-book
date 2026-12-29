/* ============================================================
   sparkBook · src/editor/RichEditor/session.ts

   One rich editor per open document. Only the active tab's surface is
   mounted, and ProseMirror's undo history cannot be moved to a new
   editor (each one builds its own schema), so the editor itself is
   kept until the document closes.
   ============================================================ */
import { Editor, Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Selection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import Link from "@tiptap/extension-link";
import { useDocs } from "@store/documents";
import { bomOf, lineBreakOf } from "@editor/shared/text/lineEndings";
import { pictureIn } from "@editor/shared/text/pictures";
import { toast } from "@editor/shared/text/toast";
import { Find } from "./find";
import { loadHtml } from "./html";
import { ListItem } from "./listItem";
import { loadMarkdown, richFormat, type RichContent, type RichFormat } from "./markdown";
import { toMarkdown } from "./toMarkdown";

/* Keys the Format menu lists and the stock extensions do not bind. Routed
   through the menu's own event so there is one implementation. */
const FormatKeys = Extension.create({
  name: "sparkFormatKeys",
  addKeyboardShortcuts() {
    const send = (kind: string) => () => {
      window.dispatchEvent(new CustomEvent(`spark:rich:format:${kind}`));
      return true;
    };
    return {
      "Mod-[": send("headingPromote"),
      "Mod-]": send("headingDemote"),
      "Mod-k": send("link"),
      "Mod-Shift-.": send("quote"),
    };
  },
});

/* What a file says that the stock schema has nowhere to keep. */
const Details = Extension.create({
  name: "sparkDetails",
  addGlobalAttributes() {
    return [
      { types: ["link"], attributes: { title: { default: null } } },
      // No blank lines between the items. Markdown shows the two apart.
      { types: ["bulletList", "orderedList"], attributes: { tight: { default: true, rendered: false } } },
    ];
  },
});

/* Module-level, so the markdown parser built from them is built once.
   FormatKeys and Find add no schema, so the markdown schema is unaffected. */
export const EXTENSIONS = [
  StarterKit.configure({ code: false, listItem: false, codeBlock: { HTMLAttributes: { class: "rich-code" } } }),
  // The stock mark refuses all others, which strips the link and the bold
  // from linked and bold code. The low priority puts it innermost, where
  // the Markdown writer needs it.
  Code.extend({ excludes: "", priority: 10 }),
  // Null, or the extension's own target and rel are written onto every
  // link in the file. Clicks go through followLink, which needs neither.
  Link.configure({ openOnClick: false, HTMLAttributes: { target: null, rel: null, class: null } }),
  ListItem,
  Details,
  FormatKeys,
  Find,
];

interface RichLoad extends RichContent {
  /** What edits are saved as; null when rich text cannot hold the file. */
  format: RichFormat | null;
  /** The text was not even loaded. */
  tooLarge?: boolean;
}

/** Characters. Beyond this the window stands still for seconds while the
    file opens, and for half of one at every key. */
const LARGEST = 2_000_000;

/** Decide what the surface shows and writes back. */
function loadFor(name: string | null, file: string): RichLoad {
  const raw = file.slice(bomOf(file).length);
  const format = richFormat(name, raw);
  if (format && raw.length > LARGEST) {
    return { format, content: "", readOnlyReason: "This file is too large.", normalises: false, tooLarge: true };
  }
  if (format === "markdown") return { format, ...loadMarkdown(raw, EXTENSIONS) };
  if (format === "html") return { format, ...loadHtml(raw, EXTENSIONS) };
  return { format: null, content: "", readOnlyReason: null, normalises: false };
}

export function refusePicture(): void {
  toast("info", "Rich text cannot hold pictures", "Switch to Markdown to add one.");
}

/** Answers a paste or a drop that brings a picture and no text. Left to
    itself the paste does nothing, and the drop leaves the app. */
function refusesPicture(_view: unknown, event: Event): boolean {
  const { clipboardData, dataTransfer } = event as ClipboardEvent & DragEvent;
  if (!pictureIn(clipboardData ?? dataTransfer)) return false;
  event.preventDefault();
  refusePicture();
  return true;
}

export class RichSession {
  readonly editor: Editor;
  load: RichLoad;
  /** Set while the surface is on screen, which uses the editor to the end
      of its closing animation. */
  mounted = false;
  private eol: string;
  /** The file as it was loaded, the line breaks it ends in, and what the
      editor made of it. */
  private file: { raw: string; ending: string; doc: PMNode };

  constructor(private readonly docId: string, name: string | null, private raw: string) {
    this.load = loadFor(name, raw);
    this.eol = lineBreakOf(raw) ?? "\n";
    this.editor = new Editor({
      extensions: EXTENSIONS,
      content: this.load.content,
      editable: this.writable,
      // A read-only page takes the focus too, or no key reaches it.
      editorProps: {
        attributes: { tabindex: "0" },
        handleDOMEvents: {
          paste: refusesPicture,
          drop: refusesPicture,
          // The browser puts the caret of a page that is given the focus at
          // its start. ProseMirror puts that right later, and scrolls there.
          focus: (view) => { view.focus(); },
        },
        // HTML has no task lists. A file with a box in it opens read-only.
        transformPastedHTML: (html) => (this.load.format === "html" ? html.replace(/<input\b[^>]*>/gi, "") : html),
      },
      onUpdate: () => this.write(),
    });
    this.file = this.loaded(raw);
  }

  private loaded(raw: string) {
    return { raw, ending: raw ? /[\r\n]*$/.exec(raw)![0] : this.eol, doc: this.editor.state.doc };
  }

  get writable(): boolean {
    return this.load.format !== null && this.load.readOnlyReason === null;
  }

  /** Whether it can go on with a document that now says `raw`. */
  holds(name: string | null, raw: string): boolean {
    return richFormat(name, raw) === this.load.format;
  }

  private write(): void {
    // A read-only view never writes: menu and palette commands can still
    // change what it shows, and serialising that would drop the content
    // that made it read-only.
    if (!this.writable) return;
    // Markdown stays markdown. Writing HTML here is what used to turn a
    // .md file into HTML on the first keystroke.
    const { doc } = this.editor.state;
    const { raw, ending } = this.file;
    if (doc.eq(this.file.doc)) {
      // Everything is undone, so the file is what it was to the byte.
      this.raw = raw;
    } else {
      const text = this.load.format === "markdown" ? toMarkdown(doc).replace(/\n$/, "") : this.editor.getHTML();
      this.raw = bomOf(raw) + text.replaceAll("\n", this.eol) + ending;
    }
    useDocs.getState().setRaw(this.docId, this.raw);
  }

  /** Show text the store holds and this editor did not write, such as
      Revert File. Otherwise the next keystroke writes the old text back. */
  adopt(name: string | null, raw: string): void {
    if (raw === this.raw) return;
    const whole = this.writable;
    this.raw = raw;
    this.eol = lineBreakOf(raw) ?? this.eol;
    this.load = loadFor(name, raw);
    this.editor.setEditable(this.writable, false);
    const caret = this.editor.state.selection.from;
    this.editor
      .chain()
      .setMeta("preventAutolink", true)
      .setContent(this.load.content, false)
      .command(({ tr }) => {
        closeHistory(tr).setSelection(Selection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size))));
        return true;
      })
      .run();
    // What was shown until now had lost part of its file. An undo would
    // bring it back, and write it.
    if (!whole) {
      const { doc, selection, plugins } = this.editor.state;
      this.editor.view.updateState(EditorState.create({ doc, selection, plugins }));
    }
    this.file = this.loaded(raw);
  }
}

const sessions = new Map<string, RichSession>();

function drop(docId: string): void {
  sessions.get(docId)?.editor.destroy();
  sessions.delete(docId);
}

useDocs.subscribe((s) => {
  for (const [id, session] of sessions) if (!s.docs[id] && !session.mounted) drop(id);
});

/** The session for a document, new or as it was left. Safe to call twice
    for one mount, as StrictMode does. */
export function richSession(docId: string): RichSession {
  const doc = useDocs.getState().docs[docId];
  const name = doc?.path ?? doc?.name ?? null;
  const raw = doc?.raw ?? "";
  const kept = sessions.get(docId);
  if (kept?.holds(name, raw)) {
    // Text that changed while it was away is one more step to undo.
    kept.adopt(name, raw);
    return kept;
  }
  drop(docId);
  const session = new RichSession(docId, name, raw);
  sessions.set(docId, session);
  return session;
}

/** Mark the session on screen. The cleanup lets it go if the document has
    been closed. */
export function holdSession(docId: string, session: RichSession): () => void {
  session.mounted = true;
  return () => {
    session.mounted = false;
    if (!useDocs.getState().docs[docId]) drop(docId);
  };
}
