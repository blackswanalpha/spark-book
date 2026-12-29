/* ============================================================
   sparkBook · src/editor/RichEditor/markdown.ts

   Markdown in and out of the rich-text surface.

   The rich editor used to accept only HTML. A markdown file switched
   to rich mode showed an empty page, and the first keystroke replaced
   the whole file with HTML. Now a markdown document is parsed into the
   editor's own schema and every edit is written back as markdown.

   Only what the editor can hold is editable. Markdown that carries
   anything else — images, tables, raw HTML, front matter, footnotes —
   opens read-only, because re-serialising it would drop
   that content from the file.

   Parsing uses prosemirror-markdown (shipped with @tiptap/pm) over
   markdown-it, mapped onto TipTap's node names. toMarkdown.ts writes.
   ============================================================ */
import MarkdownIt from "markdown-it";
import { getSchema, type AnyExtension, type JSONContent } from "@tiptap/core";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { MarkdownParser } from "@tiptap/pm/markdown";
import { renderMd } from "@editor/MarkdownEditor/renderMd";
import { TASK } from "@editor/shared/text/tasks";
import { toMarkdown } from "./toMarkdown";

/** What the rich surface stores for a document, from its name and text. */
export type RichFormat = "html" | "markdown";

const MARKDOWN_EXT = /\.(md|markdown|mdown|mkd)$/i;
const HTML_EXT = /\.html?$/i;

/**
 * The format rich mode reads and writes for a document, or null when rich
 * text cannot represent it at all (JSON, source code, SVG, plain text…).
 * A document with no extension — a new, unsaved one — is markdown unless
 * it already holds HTML.
 */
export function richFormat(name: string | null, raw: string): RichFormat | null {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  if (HTML_EXT.test(base)) return "html";
  if (MARKDOWN_EXT.test(base)) return "markdown";
  if (!base.includes(".")) return raw.trimStart().startsWith("<") ? "html" : "markdown";
  return null;
}

/* ---------- Parsing ---------- */

const tokenizer = new MarkdownIt("commonmark", { html: true }).enable(["strikethrough", "table"]);

/* A task's mark goes from the text to its list item. Before the inline
   rules, where an escaped one still has its backslash. */
tokenizer.core.ruler.after("block", "tasks", ({ tokens }) => {
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i - 2].type !== "list_item_open" || tokens[i - 1].type !== "paragraph_open") continue;
    const mark = TASK.exec(tokens[i].content);
    if (!mark) continue;
    tokens[i - 2].attrSet("checked", String(mark[1] !== " "));
    tokens[i].content = tokens[i].content.slice(mark[0].length);
  }
});

/** Constructs recognised in the source that the editor has no node for. */
const UNSUPPORTED_TOKENS: Record<string, string> = {
  image: "images",
  html_block: "HTML",
  html_inline: "HTML",
  table_open: "tables",
};

type Tokens = ReturnType<typeof tokenizer.parse>;

/** Whether the list opening at `i` has no blank lines between its items. */
function isTight(tokens: Tokens, i: number): boolean {
  const { level } = tokens[i];
  for (let j = i + 1; tokens[j].level > level; j++) {
    if (tokens[j].type === "paragraph_open" && tokens[j].level === level + 2) return tokens[j].hidden;
  }
  return true;
}

function makeParser(schema: Schema): MarkdownParser {
  const parser = new MarkdownParser(schema, tokenizer, {
    blockquote: { block: "blockquote" },
    paragraph: { block: "paragraph" },
    list_item: {
      block: "listItem",
      getAttrs: (tok) => ({ checked: tok.attrGet("checked") === null ? null : tok.attrGet("checked") === "true" }),
    },
    bullet_list: { block: "bulletList", getAttrs: (_, tokens, i) => ({ tight: isTight(tokens, i) }) },
    ordered_list: {
      block: "orderedList",
      getAttrs: (tok, tokens, i) => ({ start: Number(tok.attrGet("start") ?? 1), tight: isTight(tokens, i) }),
    },
    heading: { block: "heading", getAttrs: (tok) => ({ level: Number(tok.tag.slice(1)) }) },
    code_block: { block: "codeBlock", noCloseToken: true },
    fence: {
      block: "codeBlock",
      getAttrs: (tok) => ({ language: tok.info.trim() || null }),
      noCloseToken: true,
    },
    hr: { node: "horizontalRule" },
    hardbreak: { node: "hardBreak" },
    em: { mark: "italic" },
    strong: { mark: "bold" },
    s: { mark: "strike" },
    link: {
      mark: "link",
      getAttrs: (tok) => ({ href: tok.attrGet("href"), title: tok.attrGet("title") || null }),
    },
    code_inline: { mark: "code", noCloseToken: true },
  });
  // A soft line break stays a newline, so a paragraph wrapped at 80
  // columns in the file is still wrapped there after an edit elsewhere.
  // `tokenHandlers` is a runtime field the typings mark internal.
  const handlers = (parser as unknown as {
    tokenHandlers: Record<string, (state: { addText: (t: string) => void }) => void>;
  }).tokenHandlers;
  handlers.softbreak = (state) => state.addText("\n");
  return parser;
}

/* ---------- Loading ---------- */

export interface RichContent {
  /** The document in the editor's schema — or, when it could not be
      parsed into it, HTML from the preview renderer so the read-only
      view still shows the text. */
  content: JSONContent | string;
  /** Why it cannot be edited here, or null when it can. */
  readOnlyReason: string | null;
  /** Editing will rewrite some of the file's markdown formatting (list
      markers, emphasis style, blank lines) though not its content. */
  normalises: boolean;
}

/* Recognised by pattern rather than by token: commonmark reads them as
   ordinary text, so the parse "succeeds" and the meaning is lost. */
const TEXT_LEVEL_UNSUPPORTED: [RegExp, string][] = [
  [/^---\r?\n[\s\S]*?\r?\n(---|\.\.\.)\s*(\r?\n|$)/, "front matter"],
  [/\[\^[^\]\s]+\]/, "footnotes"],
];

const schemaCache = new WeakMap<readonly AnyExtension[], { schema: Schema; parser: MarkdownParser }>();

function parserFor(extensions: readonly AnyExtension[]) {
  let hit = schemaCache.get(extensions);
  if (!hit) {
    const schema = getSchema([...extensions]);
    hit = { schema, parser: makeParser(schema) };
    schemaCache.set(extensions, hit);
  }
  return hit;
}

/** The schema an editor built from `extensions` has. */
export function schemaFor(extensions: readonly AnyExtension[]): Schema {
  return parserFor(extensions).schema;
}

function unsupportedIn(md: string): string[] {
  const found = new Set<string>();
  for (const [re, what] of TEXT_LEVEL_UNSUPPORTED) if (re.test(md)) found.add(what);
  const walk = (tokens: Tokens) => {
    for (const t of tokens) {
      const what = UNSUPPORTED_TOKENS[t.type];
      if (what) found.add(what);
      if (t.children) walk(t.children);
    }
  };
  const env: { references?: Record<string, unknown> } = {};
  walk(tokenizer.parse(md, env));
  // A definition is written into the links that use it. One that nothing
  // uses, such as the "[//]: # (note)" comment, would go. The mark of a
  // ticked task is no use of "[x]: …".
  const plain = md.replace(/([-*+]|\d[.)])\s+\[x\](?=\s)/gi, "$1 ").replace(/\s+/g, " ").toLowerCase().toUpperCase();
  if (Object.keys(env.references ?? {}).some((label) => plain.split(`[${label}]`).length < 3)) {
    found.add("link definitions nothing uses");
  }
  return [...found];
}

/** What `md` says, for comparing two texts: its blocks, and each run of
    text with the marks on it in no particular order. */
function meaningOf(md: string): string {
  const said: unknown[] = [];
  for (const block of tokenizer.parse(md, {})) {
    if (block.type !== "inline") {
      const isCode = block.type === "fence" || block.type === "code_block";
      said.push(isCode ? [block.info.trim(), block.content.replace(/\n$/, "")] : [block.type, block.tag, block.hidden, block.attrs]);
      continue;
    }
    const open: string[] = [];
    const runs: { marks: string; text: string }[] = [];
    for (const t of block.children ?? []) {
      if (t.nesting === 1) open.push(JSON.stringify([t.tag, t.attrs]));
      else if (t.nesting === -1) open.pop();
      else {
        const marks = [...new Set([...open, t.type === "text" || t.type === "softbreak" ? "" : t.type])].sort().join();
        const text = t.type === "softbreak" ? " " : t.content;
        if (!text) continue;
        const last = runs[runs.length - 1];
        if (last?.marks === marks) last.text += text;
        else runs.push({ marks, text });
      }
    }
    said.push(runs);
  }
  return JSON.stringify(said);
}

export function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Parse `md` for the editor built from `extensions`. Never throws: content
 * the editor cannot hold comes back read-only with the reason.
 */
export function loadMarkdown(md: string, extensions: readonly AnyExtension[]): RichContent {
  const { parser } = parserFor(extensions);
  const unsupported = unsupportedIn(md);
  let doc: PMNode | null = null;
  try {
    doc = parser.parse(md);
  } catch {
    if (unsupported.length === 0) unsupported.push("structure rich text cannot hold");
  }
  if (!doc) {
    return {
      // The page has no tables, and would run their cells together.
      content: renderMd(md, false),
      readOnlyReason: `This file has ${listOf(unsupported)}.`,
      normalises: false,
    };
  }
  const written = toMarkdown(doc);
  if (unsupported.length === 0 && meaningOf(written) !== meaningOf(md)) unsupported.push("nested formatting");
  const normalises = written.trimEnd() !== md.replace(/\r\n?/g, "\n").trimEnd();
  return {
    content: doc.toJSON() as JSONContent,
    readOnlyReason: unsupported.length ? `This file has ${listOf(unsupported)}.` : null,
    normalises,
  };
}
