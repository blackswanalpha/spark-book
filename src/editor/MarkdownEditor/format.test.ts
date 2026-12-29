/* The formatting buttons on the source. "[" and "]" mark the selection, or
   "|" the caret; "«" and "»" stand for brackets of the text itself. */
import { describe, it, expect } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { markdownWithCode } from "../CodeEditor/languages";
import { addDivider, standsIn, toggleCodeBlock, toggleInline, toggleLines } from "./format";
import { renderMd } from "./renderMd";

function stateOf(shown: string): EditorState {
  const anchor = shown.search(/[|[]/);
  const doc = shown.replace(/[|[\]]/g, "");
  const head = shown.includes("]") ? shown.indexOf("]") - 1 : anchor;
  return EditorState.create({ doc: doc.replaceAll("«", "[").replaceAll("»", "]"), selection: { anchor, head }, extensions: markdownWithCode() });
}

function after(shown: string, change: (s: EditorState) => TransactionSpec): string {
  const { state } = stateOf(shown).update(change(stateOf(shown)));
  const { from, to } = state.selection.main;
  const part = (a: number, b: number) => state.sliceDoc(a, b).replaceAll("[", "«").replaceAll("]", "»");
  return part(0, from) + (from === to ? "|" : `[${part(from, to)}]`) + part(to, state.doc.length);
}

describe("bold, italic and code", () => {
  it.each([
    ["bold", "one [two] three", "one **[two]** three"],
    ["bold", "one **[two]** three", "one [two] three"],
    ["bold", "one [**two**] three", "one [two] three"],
    ["bold", "one **t|wo** three", "one t|wo three"],
    ["bold", "one |", "one **|**"],
    ["bold", "one **|**", "one |"],
    // The key pressed again once the words are typed.
    ["bold", "one **two|**", "one **two**|"],
    ["bold", "one **two**|", "one **two****|**"],
    ["italic", "one [two] three", "one _[two]_ three"],
    ["italic", "one *t|wo* three", "one t|wo three"],
    ["italic", "one _|_", "one |"],
    ["italic", "un[frigging]believable", "un*[frigging]*believable"],
    ["italic", "un*[frigging]*believable", "un[frigging]believable"],
    ["italic", "**|**", "**_|_**"],
    ["italic", "**[two]**", "**_[two]_**"],
    ["bold", "**_[two]_**", "_[two]_"],
    ["inlineCode", "one [two] three", "one `[two]` three"],
    ["inlineCode", "one `[two]` three", "one [two] three"],
  ] as const)("%s turns %j into %j", (kind, before, expected) => {
    expect(after(before, (s) => toggleInline(s, kind))).toBe(expected);
  });
});

describe("lists and quotes", () => {
  it.each([
    ["listBullet", "[one\n\ntwo\nthree]", "- [one\n\n- two\n- three]"],
    ["listBullet", "- [one\n\n- two\n- three]", "[one\n\ntwo\nthree]"],
    ["listBullet", "[- one\ntwo]", "[- one\n- two]"],
    // A triple click selects a line and the break after it.
    ["listBullet", "[one\n]two", "- [one\n]two"],
    ["listBullet", "|", "- |"],
    ["listBullet", "- |", "|"],
    ["listBullet", "* «x» o|ne", "* o|ne"],
    ["listNumber", "[one\ntwo\nthree]", "1. [one\n2. two\n3. three]"],
    ["listNumber", "- o|ne", "1. o|ne"],
    ["listNumber", "> o|ne", "> 1. o|ne"],
    ["task", "- o|ne", "- « » o|ne"],
    ["task", "2) o|ne", "2) « » o|ne"],
    ["task", "- «x» o|ne", "o|ne"],
    ["quote", "[one\ntwo]", "> [one\n> two]"],
    ["quote", "> [one\n> two]", "[one\ntwo]"],
    ["quote", "[> one\ntwo]", "[> one\n> two]"],
  ] as const)("%s turns %j into %j", (kind, before, expected) => {
    expect(after(before, (s) => toggleLines(s, kind))).toBe(expected);
  });
});

describe("a code block", () => {
  it.each([
    ["one t|wo three\nfour", "```\none t|wo three\n```\nfour"],
    ["```\none t|wo three\n```\nfour", "one t|wo three\nfour"],
    ["|", "```\n|\n```"],
    ["```\n|\n```", "|"],
    ["o[ne\ntw]o", "```\no[ne\ntw]o\n```"],
    ["[one\n]two", "```\n[one]\n```\ntwo"],
    ["- a\n\n  o|ne", "- a\n\n  ```\n  o|ne\n  ```"],
    ["```ts\none |\ntwo", "one |\ntwo"],
  ])("turns %j into %j", (before, expected) => {
    expect(after(before, toggleCodeBlock)).toBe(expected);
  });
});

it.each([
  ["hello wo|rld", "<p>hello world</p>\n<hr/>"],
  ["hello\n|", "<p>hello</p>\n<hr/>"],
  ["|", "<hr/>"],
])("a divider after %j leaves the text what it was", (before, html) => {
  expect(renderMd(after(before, addDivider).replace("|", ""))).toBe(html);
});

it.each([
  ["## t|wo", "h2"],
  ["one **t|wo**", "bold"],
  ["one **two**|", ""],
  ["> - «x» _a `b|`_", "quote task italic inlineCode"],
  ["```sh\n# n|o heading\n```", "codeBlock"],
  ["1. on|e", "listNumber"],
])("%j stands in %j", (shown, names) => {
  expect(standsIn(stateOf(shown)).trim()).toBe(names);
});
