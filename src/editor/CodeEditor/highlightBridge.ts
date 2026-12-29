/* Bridge that re-exports lezer tag metadata so highlightStyle
   definitions in editor modules can target the right tokens. */
import { HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export { tags as tagExtension };

/** The colours of source code, in every surface that shows some. */
export const codeHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--syn-keyword)", fontWeight: "600" },
  { tag: tags.string,  color: "var(--syn-string)" },
  { tag: tags.number,  color: "var(--syn-number)" },
  { tag: tags.comment, color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: tags.variableName, color: "var(--syn-func)" },
  { tag: tags.typeName, color: "var(--syn-type)" },
  { tag: tags.tagName, color: "var(--syn-tag)" },
  { tag: tags.attributeName, color: "var(--syn-attr)" },
  { tag: tags.atom, color: "var(--syn-keyword)" },
  { tag: tags.operator, color: "var(--syn-tag)" },
  { tag: tags.punctuation, color: "var(--text)" },
  { tag: tags.meta, color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: tags.invalid, color: "var(--danger)", textDecoration: "underline wavy" },
  { tag: tags.heading, color: "var(--syn-keyword)", fontWeight: "700" },
  { tag: tags.propertyName, color: "var(--syn-attr)" },
  { tag: tags.modifier, color: "var(--syn-keyword)" },
  { tag: tags.bool, color: "var(--syn-keyword)" },
  { tag: tags.null, color: "var(--syn-keyword)" },
  { tag: tags.regexp, color: "var(--syn-regex)" },
  { tag: tags.escape, color: "var(--syn-regex)" },
  { tag: tags.url, color: "var(--syn-func)", textDecoration: "underline" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.link, color: "var(--syn-func)", textDecoration: "underline" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.inserted, color: "var(--syn-string)" },
  { tag: tags.deleted, color: "var(--syn-tag)" },
  { tag: tags.changed, color: "var(--syn-keyword)" },
]);
