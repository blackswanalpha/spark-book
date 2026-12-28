/* ============================================================
   sparkBook · src/editor/RichEditor/session.ts

   One rich editor per open document. Only the active tab's surface is
   mounted, and ProseMirror's undo history cannot be moved to a new
   editor (each one builds its own schema), so the editor itself is
   kept until the document closes or its text changes elsewhere.
   ============================================================ */
import { Editor, Extension } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import { useDocs } from "@store/documents";
import { lineBreakOf } from "@editor/shared/text/lineEndings";
import { loadHtml } from "./html";
import { loadMarkdown, richFormat, toMarkdown, type RichContent, type RichFormat } from "./markdown";

/* Ctrl+[ / Ctrl+] promote and demote headings, as the Format menu lists.
   Routed through the menu's own event so there is one implementation. */
const HeadingKeys = Extension.create({
  name: "sparkHeadingKeys",
  addKeyboardShortcuts() {
    const send = (kind: string) => () => {
      window.dispatchEvent(new CustomEvent(`spark:rich:format:${kind}`));
      return true;
    };
    return { "Mod-[": send("headingPromote"), "Mod-]": send("headingDemote") };
  },
});

/* Module-level, so the markdown parser built from them is built once.
   HeadingKeys adds no schema, so the markdown schema is unaffected. */
export const EXTENSIONS = [
  StarterKit.configure({ codeBlock: { HTMLAttributes: { class: "rich-code" } } }),
  // Null, or the extension's own target and rel are written onto every
  // link in the file. Clicks go through followLink, which needs neither.
  Link.configure({ openOnClick: false, HTMLAttributes: { target: null, rel: null, class: null } }),
  HeadingKeys,
];

interface RichLoad extends RichContent {
  /** What edits are saved as; null when rich text cannot hold the file. */
  format: RichFormat | null;
}

/** Decide what the surface shows and writes back. */
function loadFor(name: string | null, raw: string): RichLoad {
  const format = richFormat(name, raw);
  if (format === "markdown") return { format, ...loadMarkdown(raw, EXTENSIONS) };
  if (format === "html") return { format, ...loadHtml(raw, EXTENSIONS) };
  return { format: null, content: "", readOnlyReason: null, normalises: false };
}

export class RichSession {
  readonly editor: Editor;
  load: RichLoad;
  /** Set while the surface is on screen, which uses the editor to the end
      of its closing animation. */
  mounted = false;
  private eol: string;

  constructor(private readonly docId: string, name: string | null, private raw: string) {
    this.load = loadFor(name, raw);
    this.eol = lineBreakOf(raw) ?? "\n";
    this.editor = new Editor({
      extensions: EXTENSIONS,
      content: this.load.content,
      editable: this.writable,
      onUpdate: () => this.write(),
    });
  }

  get writable(): boolean {
    return this.load.format !== null && this.load.readOnlyReason === null;
  }

  shows(name: string | null, raw: string): boolean {
    return raw === this.raw && richFormat(name, raw) === this.load.format;
  }

  private write(): void {
    // A read-only view never writes: menu and palette commands can still
    // change what it shows, and serialising that would drop the content
    // that made it read-only.
    if (!this.writable) return;
    // Markdown stays markdown. Writing HTML here is what used to turn a
    // .md file into HTML on the first keystroke.
    const text = this.load.format === "markdown" ? toMarkdown(this.editor.state.doc) : this.editor.getHTML();
    this.raw = text.replaceAll("\n", this.eol);
    useDocs.getState().setRaw(this.docId, this.raw);
  }

  /** Show text the store holds and this editor did not write: Edit > Undo,
      Revert File. Otherwise the next keystroke writes the old text back. */
  adopt(name: string | null, raw: string): void {
    if (raw === this.raw) return;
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
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(caret, tr.doc.content.size))));
        return true;
      })
      .run();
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
  if (kept?.shows(name, raw)) return kept;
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
