/* ============================================================
   sparkBook · src/editor/MarkdownEditor/fences.ts
   Code between fences, in the colours of the Code editor.
   ============================================================ */
import type { Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { languageDataProp, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { commonmarkLanguage } from "@codemirror/lang-markdown";
import { highlightCode } from "@lezer/highlight";
import { codeHighlight } from "@editor/CodeEditor/highlightBridge";
import { fenceLanguage } from "@editor/CodeEditor/languages";

const codeLine = Decoration.line({ class: "md-code-line" });

function codeLines(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const lines = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from, to,
      enter(node) {
        if (node.name !== "FencedCode" && node.name !== "CodeBlock") return;
        const last = Math.min(node.to, to);
        for (let at = doc.lineAt(Math.max(node.from, from)).from; at <= last; at = doc.lineAt(at).to + 1) lines.add(at);
        return false;
      },
    });
  }
  return Decoration.set([...lines].map((at) => codeLine.range(at)), true);
}

/** For the source. The code font goes on whole lines, since the words in
    them have the style of their own language and nothing of Markdown's. */
export const fencedCode: Extension = [
  // Only what is not Markdown: both have a style for links and headings.
  syntaxHighlighting({ style: codeHighlight.style, scope: (type) => type.prop(languageDataProp) !== commonmarkLanguage.data }),
  codeHighlight.module ? EditorView.styleModule.of(codeHighlight.module) : [],
  ViewPlugin.fromClass(class {
    lines: DecorationSet;
    constructor(view: EditorView) { this.lines = codeLines(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.lines = codeLines(u.view);
    }
  }, { decorations: (plugin) => plugin.lines }),
];

/** Characters that are coloured at once. The rest of a long page waits
    until it is about to be seen. */
const AT_ONCE = 50_000;
/** A block longer than this stays plain. */
const LONGEST = 200_000;

/** Colours one block of the preview. The style's classes are in the page,
    put there by the source beside it. */
function colour(pre: HTMLElement): void {
  const code = pre.firstElementChild!;
  const text = code.textContent!;
  const language = fenceLanguage(pre.dataset.lang ?? "");
  if (!language || text.length > LONGEST) return;
  const page = document.createDocumentFragment();
  highlightCode(text, language.parser.parse(text), codeHighlight, (part, classes) => {
    if (!classes) { page.append(part); return; }
    const span = document.createElement("span");
    span.className = classes;
    span.textContent = part;
    page.append(span);
  }, () => page.append("\n"));
  code.replaceChildren(page);
}

/** Colours blocks of the preview as they are needed. */
export class Colours {
  private readonly near = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      this.near!.unobserve(target);
      colour(target as HTMLElement);
    }
  }, { rootMargin: "600px" });

  /** Takes in blocks that are new to the page, once they are in it. */
  add(blocks: Iterable<HTMLElement>): void {
    let room = AT_ONCE;
    for (const pre of blocks) {
      room -= pre.textContent!.length;
      if (room > 0) colour(pre);
      else this.near?.observe(pre);
    }
  }

  stop(): void { this.near?.disconnect(); }
}
