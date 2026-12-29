/* ============================================================
   sparkBook · src/editor/MarkdownEditor/inline.ts

   The text inside one block of Markdown, as HTML: emphasis, code,
   links, pictures, bare addresses and line breaks. The text is escaped
   before any rule reads it, so no markup of its own gets through.
   ============================================================ */
import { linkTarget } from "@editor/shared/text/links";

const ESC: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const PLAIN = Object.fromEntries(Object.entries(ESC).map(([c, escaped]) => [escaped, c]));
export function esc(s: string) { return s.replace(/[&<>"']/g, (c) => ESC[c]); }

/** Stands in for finished HTML. A noncharacter, so no document has it. */
const HELD = "\uFDD0";
/** Comes before a character that is only itself, such as the one after a
    backslash. That one is moved up to where no rule looks for it. */
const ITSELF = "\uFDD1";
const MOVED = 0x2800;

const restore = (s: string) =>
  (s.includes(ITSELF) ? s.replace(/\uFDD1(.)/g, (_, c: string) => esc(String.fromCharCode(c.charCodeAt(0) - MOVED))) : s);

/** Where `[label]: address` lines lead, by `keyOf` the label. */
export type References = Map<string, { href: string; title: string }>;

const DEFINITION = /^ {0,3}\[(?!\^)((?:[^[\]\\]|\\.)+)\]:[ \t]*(?:<([^<>]*)>|([^\s<]\S*))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?[ \t]*$/;

/** One label for all the ways to write it. */
const keyOf = (label: string) => label.replace(/<[^>]*>|[`\\]/g, "").trim().replace(/\s+/g, " ").toLowerCase();

/** Adds what `line` defines, if anything, unless it is defined already. */
export function define(line: string, references: References): boolean {
  const m = DEFINITION.exec(line);
  if (!m) return false;
  const key = keyOf(esc(m[1]));
  if (!references.has(key)) references.set(key, { href: esc(m[2] ?? m[3]), title: esc(m[4] ?? m[5] ?? m[6] ?? "") });
  return true;
}

export function isDefined(line: string, references: References): boolean {
  const m = references.size ? DEFINITION.exec(line) : null;
  return m !== null && references.has(keyOf(esc(m[1])));
}

/** What is read before anything around it: code, an escaped character, a
    comment, an address in angle brackets, and the one tag that is let
    through, since a cell of a table has no other way to break a line. */
const FIRST = /(`+)([^`]|[^`][^]*?[^`])\1(?!`)|`+|\\(&(?:amp|lt|gt|quot|#39);|[!#$%()*+,./:;=?@[\\\]^_`{|}~-])|&lt;!--[^]*?--&gt;|&lt;((?:https?:\/\/|mailto:)(?:[^\s\\&]|&(?![lg]t;))+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)&gt;|&lt;br *\/?&gt;/gi;

const ADDRESS = String.raw`(?:&lt;((?:(?!&[lg]t;)[^\n\uFDD0])*)&gt;|((?:[^()\s\uFDD0]|\([^()\s\uFDD0]*\))*))`;
const TITLE = String.raw`(?:\s+(&quot;|&#39;)((?:(?!\5)[^])*?)\5)?`;
const TARGET = String.raw`(?:(\()${ADDRESS}${TITLE}\s*\)|\[([^[\]]*)\])?`;
const PICTURE = new RegExp(String.raw`!\[([^[\]\uFDD0]*)\]${TARGET}`, "g");
const LINK = new RegExp(String.raw`\[((?:[^[\]]|\[(?:[^[\]]|\[[^[\]]*\])*\](?!\())*)\]${TARGET}`, "g");
const BARE = /https?:\/\/(?:[^\s&\uFDD0]|&amp;)+/gi;

/** `s` is already escaped, so nothing here escapes it again: that broke
    every address with an "&" in it and showed `&lt;` in code.

    Finished tags are set aside until the end. A later rule matching
    inside one could close its attribute early and turn document text
    into attributes of its own, `onclick` included.

    Most text has few kinds of marks, so each rule is asked only where a
    mark of its own is. */
export function inline(s: string, references: References): string {
  if (!/[*_~`[\\&\n\uFDD0\uFDD1]|:\/\//.test(s)) return s;
  const held: string[] = [];
  let text = /[\uFDD0\uFDD1]/.test(s) ? s.replace(/[\uFDD0\uFDD1]/g, "") : s;
  if (/[`\\]|&lt;/.test(text)) text = text.replace(FIRST, (all, ticks, code: string, char, address, at, whole: string) => {
    if (ticks) return hold(held, `<code>${code.replaceAll("\n", " ").replace(/^ ([^]*[^ ][^]*) $/, "$1")}</code>`);
    if (char) return ITSELF + String.fromCharCode((PLAIN[char] ?? char).charCodeAt(0) + MOVED);
    // An address in angle brackets may also be the end of a link.
    if (address) return whole.startsWith("](", at - 2) ? all : hold(held, link(/^\w+:/.test(address) ? address : `mailto:${address}`, "", address));
    return all[0] === "`" ? all : all.startsWith("&lt;!") ? "" : hold(held, "<br/>");
  });
  if (text.includes("[")) {
    if (text.includes("![")) text = text.replace(PICTURE, (all, alt: string, ...m) => {
      const to = targetOf(held, references, alt, m);
      return to ? hold(held, `<img alt="${alt}" src="${to.href}"${to.title && ` title="${to.title}"`} />`) : all;
    });
    text = text.replace(LINK, (all, inside: string, ...m) => {
      const to = targetOf(held, references, inside, m);
      // A link inside another one is the one that counts.
      if (!to || (inside.includes(HELD) && settle(held, inside).includes("<a "))) return all;
      return linkTarget(restore(to.href)).kind === "none" ? inside : hold(held, link(to.href, to.title, inside));
    });
  }
  if (text.includes("://")) text = text.replace(BARE, (all, at: number, whole: string) => {
    const address = at > 0 && /[\p{L}\p{N}]/u.test(whole[at - 1]) ? "" : withoutEnd(all);
    return /^https?:\/\/[\p{L}\p{N}]/iu.test(address) ? hold(held, link(address, "", address)) + all.slice(address.length) : all;
  });
  return settle(held, finish(text));
}

const settle = (held: string[], html: string) => (html.includes(HELD) ? html.replace(/\uFDD0(\d+)\uFDD0/g, (_, i) => held[i]) : html);
const hold = (held: string[], html: string) => HELD + (held.push(restore(settle(held, html))) - 1) + HELD;
const link = (href: string, title: string, inside: string) =>
  `<a href="${href}"${title && ` title="${title}"`} rel="noreferrer noopener">${finish(inside)}</a>`;

/** The address and title a link or picture names, or nothing. `m` is what
    TARGET found. */
function targetOf(held: string[], references: References, text: string, m: (string | undefined)[]) {
  const [paren, angled, plain, , title = "", label] = m;
  if (paren) {
    return {
      href: (angled ?? plain ?? "").replaceAll("&amp;amp;", "&amp;"),
      title: title && settle(held, title).replace(/<\/?code>/g, "`").replace(/<[^>]*>/g, ""),
    };
  }
  return references.size ? references.get(keyOf(settle(held, restore(label || text)))) : undefined;
}

/** A bare address without what belongs to the sentence around it. */
function withoutEnd(address: string): string {
  let end = address.length;
  let open = address.split("(").length - address.split(")").length;
  for (; end > 0; end--) {
    const c = address[end - 1];
    if (c === ")" && open < 0) open++;
    else if (!"?!.,:*_~]".includes(c) && !(c === ";" && address.slice(end - 5, end) !== "&amp;")) break;
  }
  return address.slice(0, end);
}

/** The rules for text that is in no tag. */
function finish(s: string): string {
  let html = /[*_~]/.test(s) ? emphasis(s) : s;
  if (html.includes("&amp;")) html = html.replace(/&amp;(#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi, "&$1;");
  return restore(html.replaceAll("\n", "<br/>"));
}

interface Marks {
  /** Which part of the text they are, and how many are still unused. */
  part: number;
  left: number;
  length: number;
  char: string;
  alsoCloses: boolean;
  tags: string;
}

const isSpace = (c: string | undefined) => c === undefined || c === " " || /\s/.test(c);
const isSign = (c: string) => !/[a-z\d]/i.test(c) && /[\p{P}\p{S}\uFDD0\uFDD1]/u.test(c);

/** Emphasis by the rules of CommonMark: a run of marks opens where text
    follows it and closes where text comes before it, and each one that
    closes takes the nearest one that opened. */
function emphasis(s: string): string {
  const parts = s.split(/(\*+|_+|~{2,})/);
  if (parts.length === 1) return s;
  const open: Marks[] = [];
  /** How far down `open` a search for each kind has found nothing. */
  const none: Record<string, number> = {};
  let at = 0;
  for (let part = 1; part < parts.length; part += 2) {
    const { length } = parts[part];
    const char = parts[part][0];
    at += parts[part - 1].length;
    const before = s[at - 1];
    const after = s[at + length];
    at += length;
    const follows = !isSpace(after) && (!isSign(after) || isSpace(before) || isSign(before));
    const precedes = !isSpace(before) && (!isSign(before) || isSpace(after) || isSign(after));
    // Marks within a word are part of it when they are underscores.
    const opens = follows && (char !== "_" || !precedes || isSign(before));
    const closes = precedes && (char !== "_" || !follows || isSign(after));
    if (char === "~" && length !== 2) continue;

    let left = length;
    let html = "";
    const kind = `${char}${opens}${length % 3}`;
    while (closes && left > 0) {
      let i = open.length - 1;
      const stop = none[kind] ?? 0;
      for (; i >= stop; i--) {
        const o = open[i];
        if (o.char !== char) continue;
        // Of "*a**b*" the middle is neither the end of one nor of two.
        if (char === "~" || !(opens || o.alsoCloses) || (o.length + length) % 3 || !(length % 3)) break;
      }
      if (i < stop) { none[kind] = open.length; break; }
      const o = open[i];
      const used = Math.min(2, left, o.left);
      const tag = char === "~" ? "del" : used === 2 ? "strong" : "em";
      o.tags = `<${tag}>${o.tags}`;
      html += `</${tag}>`;
      o.left -= used;
      left -= used;
      parts[o.part] = char.repeat(o.left) + o.tags;
      open.length = o.left ? i + 1 : i;
      for (const key in none) none[key] = Math.min(none[key], open.length);
    }
    parts[part] = html + char.repeat(left);
    if (opens && left) open.push({ part, left, length, char, alsoCloses: closes, tags: "" });
    // What it closed stays in front of the marks it opens.
    if (opens && left && html) { parts[part] = char.repeat(left); parts[part - 1] += html; }
  }
  return parts.join("");
}
