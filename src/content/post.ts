/* ============================================================
   sparkBook · src/content/post.ts

   Reads and edits `*.post.md`: front matter, the shared text, then a
   section for each platform that has its own.

   Editing works on the file's text, never on a re-rendered copy, so
   comments, unknown keys, list style, quotes and line endings that a
   change does not concern come out byte for byte as they went in. The
   front matter is the small part of YAML such a file needs.
   ============================================================ */
import { isPlatformId, measure, PLATFORMS, type PlatformId } from "./platforms";

export const POST_STATUSES = ["draft", "ready", "scheduled", "posted"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface Post {
  title: string;
  status: PostStatus;
  /** Local time, "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". Null when unset or unreadable. */
  date: string | null;
  platforms: PlatformId[];
  /** Paths relative to the post, in the order they go out. */
  media: string[];
  /** The text for every platform without its own. */
  shared: string;
  /** "" is a platform's own, empty text. A missing key means the shared one. */
  own: Partial<Record<PlatformId, string>>;
}

/** Fields to change. `own` is merged: `undefined` removes a platform's text. */
export type PostPatch = Partial<Post>;

/* ---------- Text ---------- */

const LEADING_BLANK = /^(?:[ \t]*(?:\r\n|\r|\n))+/;

/** `text` as a post holds it: "\n" line breaks, no blank lines around it. */
export function tidyText(text: string): string {
  return text.replace(LEADING_BLANK, "").trimEnd().replace(/\r\n?/g, "\n");
}

export const textFor = (post: Pick<Post, "shared" | "own">, platform: PlatformId): string =>
  post.own[platform] ?? post.shared;

/* ---------- Where things are in the file ---------- */

interface Item { from: number; to: number; text: string; lineFrom: number; lineTo: number }

interface Field {
  key: string;
  /** Just past the colon. */
  colon: number;
  /** The value, quotes and brackets included, comments not. */
  from: number;
  to: number;
  kind: "empty" | "scalar" | "flow" | "block";
  text: string;
  items: Item[];
}

interface Section {
  /** Null for the shared text. Otherwise the name in the marker. */
  name: string | null;
  markerFrom: number;
  from: number;
  to: number;
}

interface Layout {
  /** Where a new field goes, or null without front matter. */
  fieldsEnd: number | null;
  fields: Field[];
  bodyFrom: number;
  sections: Section[];
}

const FRONT = /^(\ufeff?)---[ \t]*(?:\r\n|\r|\n)([\s\S]*?)(?<=[\r\n])---[ \t]*(?:\r\n|\r|\n|$)/;
const MARKER = /^[ \t]*<!--[ \t]*platform:[ \t]*([\w-]+)[ \t]*-->[ \t]*(?:\r\n|\r|\n|$)/gim;

function locate(raw: string): Layout {
  const front = FRONT.exec(raw);
  const bodyFrom = front ? front[0].length : /^\ufeff?/.exec(raw)![0].length;
  const fieldsFrom = front ? front[0].indexOf("\n") + 1 || front[0].indexOf("\r") + 1 : 0;
  const fieldsEnd = front ? fieldsFrom + front[2].length : null;

  const sections: Section[] = [{ name: null, markerFrom: bodyFrom, from: bodyFrom, to: raw.length }];
  for (const m of raw.slice(bodyFrom).matchAll(MARKER)) {
    const at = bodyFrom + m.index;
    sections[sections.length - 1].to = at;
    sections.push({ name: m[1].toLowerCase(), markerFrom: at, from: at + m[0].length, to: raw.length });
  }
  return { fieldsEnd, bodyFrom, sections, fields: fieldsEnd === null ? [] : readFields(raw, fieldsFrom, fieldsEnd) };
}

/* ---------- Front matter ---------- */

function lineEnd(raw: string, at: number, limit: number): number {
  const brk = /\r\n|\r|\n/g;
  brk.lastIndex = at;
  const m = brk.exec(raw);
  return m && m.index < limit ? m.index + m[0].length : limit;
}

function readFields(raw: string, from: number, limit: number): Field[] {
  const fields: Field[] = [];
  for (let at = from; at < limit;) {
    const key = /^([\w-]+)[ \t]*:(?=\s|$)/.exec(raw.slice(at, lineEnd(raw, at, limit)));
    if (!key) {
      at = lineEnd(raw, at, limit);
      continue;
    }
    const field = readValue(raw, key[1], at + key[0].length, limit);
    fields.push(field);
    at = lineEnd(raw, Math.max(field.to, field.items.at(-1)?.lineTo ?? 0) - 1, limit);
  }
  return fields;
}

const COMMENT = /(?:^|[ \t]+)#.*$/;

/** The plain text on the line at `from`, without a comment. */
function plainOnLine(raw: string, from: number, limit: number): string {
  return raw.slice(from, lineEnd(raw, from, limit)).replace(/[\r\n]+$/, "").replace(COMMENT, "").trimEnd();
}

function readValue(raw: string, key: string, colon: number, limit: number): Field {
  const from = colon + /^[ \t]*/.exec(raw.slice(colon, limit))![0].length;
  const field = (kind: Field["kind"], to: number, text = "", items: Item[] = []): Field =>
    ({ key, colon, from: kind === "empty" ? colon : from, to, kind, text, items });

  const first = raw[from];
  if (first === "[") return readFlow(raw, from, limit, field);
  if (first === '"' || first === "'") {
    const to = quotedEnd(raw, from, limit);
    return field("scalar", to, unquote(raw.slice(from, to)));
  }
  const text = plainOnLine(raw, from, limit);
  const next = lineEnd(raw, from, limit);
  const indented = /^(?:[ \t]+\S.*(?:\r\n|\r|\n)|[ \t]*(?:\r\n|\r|\n)(?=[ \t]+\S))+/.exec(raw.slice(next, limit));

  if (!text) {
    const items = readBlock(raw, next, limit);
    if (items.length) return field("block", colon, "", items);
    if (!indented) return field("empty", colon);
  }
  if (!indented) return field("scalar", from + text.length, text);
  const more = indented[0].trimEnd();
  const lines = more.split(/\r\n|\r|\n/).map((l) => l.trim());
  const folded = /^[|>][-+\d]*$/.test(text) || !text ? lines : [text, ...lines];
  return field("scalar", next + more.length, folded.filter(Boolean).join(" "));
}

/** Past the closing quote of the string that opens at `from`. */
function quotedEnd(raw: string, from: number, limit: number): number {
  const re = raw[from] === '"' ? /"(?:[^"\\]|\\[\s\S])*"/y : /'(?:[^']|'')*'/y;
  re.lastIndex = from;
  const m = re.exec(raw);
  return m && from + m[0].length <= limit ? from + m[0].length : from + plainOnLine(raw, from, limit).length;
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0" };

function unquote(token: string): string {
  const quote = token[0];
  if ((quote !== '"' && quote !== "'") || token.length < 2 || !token.endsWith(quote)) return token;
  const inner = token.slice(1, -1).replace(/[ \t]*(?:\r\n|\r|\n)\s*/g, " ");
  if (quote === "'") return inner.replace(/''/g, "'");
  return inner.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|U([\da-f]{8})|([\s\S]))/gi, (_, x, u, U, c) =>
    c !== undefined ? ESCAPES[c] ?? c : String.fromCodePoint(Math.min(parseInt(x ?? u ?? U, 16), 0x10ffff)));
}

function readFlow(raw: string, open: number, limit: number, field: (k: "flow", to: number, t: string, i: Item[]) => Field): Field {
  const items: Item[] = [];
  let at = open + 1;
  while (at < limit && raw[at] !== "]") {
    const skip = /^(?:[\s,]|(?<=\s)#[^\r\n]*)+/.exec(raw.slice(at, limit));
    if (skip) {
      at += skip[0].length;
      continue;
    }
    const quoted = raw[at] === '"' || raw[at] === "'";
    const to = quoted
      ? Math.max(at + 1, quotedEnd(raw, at, limit))
      : at + Math.max(1, /^(?:[^,\]\r\n#]|(?<!\s)#)*/.exec(raw.slice(at, limit))![0].trimEnd().length);
    items.push({ from: at, to, text: unquote(raw.slice(at, to)), lineFrom: at, lineTo: to });
    at = to;
  }
  return field("flow", Math.min(at + 1, limit), "", items);
}

function readBlock(raw: string, from: number, limit: number): Item[] {
  const items: Item[] = [];
  let indent: string | null = null;
  for (let at = from; at < limit;) {
    const end = lineEnd(raw, at, limit);
    const line = raw.slice(at, end);
    const dash = /^([ \t]*)-(?:[ \t]+|(?=[\r\n]|$))/.exec(line);
    if (dash && (indent === null || dash[1] === indent)) {
      indent = dash[1];
      const start = at + dash[0].length;
      const quoted = raw[start] === '"' || raw[start] === "'";
      const to = quoted ? quotedEnd(raw, start, limit) : start + plainOnLine(raw, start, limit).length;
      items.push({ from: start, to, text: unquote(raw.slice(start, to)), lineFrom: at, lineTo: end });
    } else if (/^[ \t]*(?:#|[\r\n]|$)/.test(line)) {
      // A comment or a blank line between items.
    } else if (items.length && line.startsWith(`${indent} `)) {
      items[items.length - 1].lineTo = end;
    } else {
      break;
    }
    at = end;
  }
  return items;
}

/* ---------- Reading ---------- */

const pad = (n: number | string) => String(n).padStart(2, "0");

/** A date as the front matter may write it, in the form `Post` holds. */
function readDate(text: string): string | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[Tt ]+(\d{1,2}):(\d\d)(?::\d\d(?:\.\d+)?)?)?[ \t]*(Z|[+-]\d\d:?\d\d)?$/.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, zone] = m;
  const day = new Date(Date.UTC(+y, +mo - 1, +d));
  if (day.getUTCMonth() !== +mo - 1 || day.getUTCDate() !== +d) return null;
  if (h === undefined) return `${y}-${mo}-${d}`;
  if (+h > 23 || +mi > 59) return null;
  const local = `${y}-${mo}-${d}T${pad(h)}:${mi}`;
  if (!zone) return local;
  const at = new Date(`${local}:00${zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone}`);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

const readPlatform = (text: string): PlatformId | null => {
  const id = text.trim().toLowerCase();
  return isPlatformId(id) ? id : null;
};
const readPath = (text: string): string | null => text.trim() || null;

/** The entries of a list, however it is written. */
function entries(field: Field | undefined): string[] {
  if (!field) return [];
  if (field.kind === "scalar") return field.text.split(",");
  return field.items.map((i) => i.text);
}

const known = <T>(field: Field | undefined, read: (text: string) => T | null): T[] =>
  entries(field).map(read).filter((v): v is T => v !== null);

export function parsePost(raw: string): Post {
  const { fields, sections } = locate(raw);
  const field = (key: string) => fields.find((f) => f.key === key);
  const status = field("status")?.text.trim().toLowerCase() as PostStatus | undefined;
  const own: Post["own"] = {};
  for (const s of sections) {
    if (s.name && isPlatformId(s.name)) own[s.name] ??= tidyText(raw.slice(s.from, s.to));
  }
  return {
    title: field("title")?.text.trim() ?? "",
    status: status && POST_STATUSES.includes(status) ? status : "draft",
    date: readDate(field("date")?.text ?? ""),
    platforms: [...new Set(known(field("platforms"), readPlatform))],
    media: known(field("media"), readPath),
    shared: tidyText(raw.slice(sections[0].from, sections[0].to)),
    own,
  };
}

/* ---------- Writing ---------- */

interface Edit { from: number; to: number; text: string }

function apply(raw: string, edits: Edit[]): string {
  let out = "";
  let at = 0;
  for (const e of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
    out += raw.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + raw.slice(at);
}

const eolOf = (raw: string) => /\r\n|\r|\n/.exec(raw)?.[0] ?? "\n";

/** True when YAML would read `text` back as this same string without quotes. */
function isPlain(text: string): boolean {
  return text.trim() === text && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(text) && !/[\r\n\t,[\]{}]|:(?:\s|$)|\s#/.test(text)
    && !/^(?:true|false|yes|no|on|off|null|~)$/i.test(text) && !/^[-+.]?\d[\d\s_.:eExXTZ+-]*$/.test(text);
}

function encode(text: string, like = ""): string {
  if (like.startsWith("'") && !/[\r\n]/.test(text)) return `'${text.replace(/'/g, "''")}'`;
  if (like.startsWith('"') || !isPlain(text)) return JSON.stringify(text);
  return text;
}

/** A title may hold commas and brackets unquoted. An entry of a list may not. */
const encodeLine = (text: string, like: string) =>
  !/^['"]/.test(like) && text && isPlain(text.replace(/(?<=.)[,[\]{}]/g, "")) ? text : encode(text, like);

function withField(raw: string, key: string, value: string): string {
  let text = raw;
  let { fieldsEnd } = locate(text);
  const eol = eolOf(raw);
  if (fieldsEnd === null) {
    const bom = raw.startsWith("\ufeff") ? 1 : 0;
    const body = raw.slice(bom);
    text = `${raw.slice(0, bom)}---${eol}---${eol}${LEADING_BLANK.test(body) ? "" : eol}${body}`;
    fieldsEnd = bom + 3 + eol.length;
  }
  return `${text.slice(0, fieldsEnd)}${key}: ${value}${eol}${text.slice(fieldsEnd)}`;
}

/** Set a one-line value. "" leaves the key, and its comment, with nothing in it. */
function setScalar(raw: string, key: string, write: (was: string) => string): string {
  const field = locate(raw).fields.find((f) => f.key === key);
  if (!field) {
    const value = write("");
    return value ? withField(raw, key, value) : raw;
  }
  const value = write(field.kind === "scalar" ? raw.slice(field.from, field.to) : "");
  const whole = field.kind === "block" ? field.items.at(-1)!.to : field.to;
  return apply(raw, [{ from: field.colon, to: Math.max(whole, field.colon), text: value ? ` ${value}` : "" }]);
}

function setList<T extends string>(raw: string, key: string, next: T[], read: (text: string) => T | null): string {
  const field = locate(raw).fields.find((f) => f.key === key);
  if (!field) return next.length ? withField(raw, key, `[${next.map((v) => encode(v)).join(", ")}]`) : raw;

  const strangers = entries(field).filter((t) => t.trim() && read(t) === null);
  if (!field.items.length) {
    const list = [...strangers.map((t) => t.trim()), ...next];
    return apply(raw, [{ from: field.colon, to: field.to, text: ` [${list.map((v) => encode(v)).join(", ")}]` }]);
  }

  const { items } = field;
  const slots = items.filter((i) => read(i.text) !== null);
  const spare = [...slots];
  const reused = next.map((value) => {
    const at = spare.findIndex((i) => read(i.text) === value);
    return at < 0 ? null : spare.splice(at, 1)[0];
  });
  // A list with nothing left to copy the style from keeps one entry to write over.
  if (next.length && spare.length === items.length) spare.shift();
  const gone = new Set(spare);
  const kept = slots.filter((i) => !gone.has(i));
  const token = (i: number) => (reused[i] ? raw.slice(reused[i].from, reused[i].to) : encode(next[i]));

  const edits: Edit[] = kept.flatMap((slot, i) => {
    const text = token(i);
    return text === raw.slice(slot.from, slot.to) ? [] : [{ from: slot.from, to: slot.to, text }];
  });
  const added = next.slice(kept.length).map((_, i) => token(kept.length + i));
  const last = items[items.length - 1];

  if (field.kind === "block") {
    for (const i of gone) edits.push({ from: i.lineFrom, to: i.lineTo, text: "" });
    if (gone.size === items.length) edits.push({ from: field.colon, to: field.colon, text: " []" });
    const lead = raw.slice(last.lineFrom, last.from).replace(/-$/, "- ");
    edits.push({ from: last.lineTo, to: last.lineTo, text: added.map((t) => `${lead}${t}${eolOf(raw)}`).join("") });
  } else {
    items.forEach((it, i) => {
      if (!gone.has(it)) return;
      const more = items.slice(i + 1).some((later) => !gone.has(later));
      edits.push(more ? { from: it.from, to: items[i + 1].from, text: "" } : { from: items[i - 1]?.to ?? it.from, to: it.to, text: "" });
    });
    const empty = gone.size === items.length;
    edits.push({ from: last.to, to: last.to, text: added.map((t, i) => (empty && i === 0 ? t : `, ${t}`)).join("") });
  }
  return apply(raw, edits);
}

/** Put `text` in a section. Blank lines around it stay as they are. */
function setSection(raw: string, layout: Layout, section: Section, text: string): string {
  const eol = eolOf(raw);
  const body = raw.slice(section.from, section.to);
  const value = tidyText(text).replace(/\n/g, eol);
  const trimmed = body.trimEnd();
  if (trimmed) {
    const lead = LEADING_BLANK.exec(body)?.[0].length ?? 0;
    return apply(raw, [{ from: section.from + lead, to: section.from + trimmed.length, text: value }]);
  }
  if (!value) return raw;
  const brk = section.from > 0 && !/[\r\n\ufeff]/.test(raw[section.from - 1]) ? eol : "";
  const gap = section.name === null && layout.fieldsEnd !== null ? eol : "";
  const tail = section.to < raw.length ? eol + eol : eol;
  return apply(raw, [{ from: section.from, to: section.to, text: brk + gap + value + tail }]);
}

function setOwn(raw: string, platform: PlatformId, text: string | undefined): string {
  const layout = locate(raw);
  const at = layout.sections.findIndex((s) => s.name === platform);
  const section = layout.sections[at];
  if (section && text !== undefined) return setSection(raw, layout, section, text);
  if (section) {
    const last = at === layout.sections.length - 1;
    const before = raw.slice(0, section.markerFrom);
    if (!last) return before + raw.slice(section.to);
    const kept = before.slice(layout.bodyFrom).trimEnd();
    return kept ? before.slice(0, layout.bodyFrom) + kept + eolOf(raw) : before;
  }
  if (text === undefined) return raw;
  const eol = eolOf(raw);
  const value = tidyText(text).replace(/\n/g, eol);
  let out = raw;
  if (out.trim() && !/[\r\n]$/.test(out)) out += eol;
  if (out.trim() && !/(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)$/.test(out)) out += eol;
  return `${out}<!-- platform: ${platform} -->${eol}${value ? value + eol : ""}`;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** `raw` with the fields in `patch` changed and nothing else. */
export function patchPost(raw: string, patch: PostPatch): string {
  const was = parsePost(raw);
  let out = raw;

  if (patch.shared !== undefined && tidyText(patch.shared) !== was.shared) {
    const layout = locate(out);
    out = setSection(out, layout, layout.sections[0], patch.shared);
  }
  for (const [name, text] of Object.entries(patch.own ?? {})) {
    const platform = name as PlatformId;
    if ((text === undefined ? undefined : tidyText(text)) !== was.own[platform]) out = setOwn(out, platform, text);
  }
  // Text that opens with a thread break must not turn into front matter.
  if (locate(raw).fieldsEnd === null && locate(out).fieldsEnd !== null) {
    const eol = eolOf(out);
    out = `---${eol}---${eol}${eol}${out}`;
  }

  const title = patch.title?.replace(/\s*[\r\n]+\s*/g, " ").trim();
  if (title !== undefined && title !== was.title) out = setScalar(out, "title", (like) => (title || /^['"]/.test(like) ? encodeLine(title, like) : ""));
  if (patch.status !== undefined && patch.status !== was.status) out = setScalar(out, "status", () => patch.status!);
  if (patch.date !== undefined && patch.date !== was.date) out = setScalar(out, "date", () => patch.date ?? "");
  if (patch.platforms && !same(patch.platforms, was.platforms)) out = setList(out, "platforms", patch.platforms, readPlatform);
  if (patch.media && !same(patch.media, was.media)) out = setList(out, "media", patch.media, readPath);
  return out;
}

/* ---------- New files ---------- */

export function newPost(init: { title: string; date?: string | null; platforms?: PlatformId[]; status?: PostStatus }): string {
  const { title, date, platforms = [], status = "draft" } = init;
  return [
    "---",
    `title: ${encodeLine(title.trim(), "")}`,
    `status: ${status}`,
    ...(date ? [`date: ${date}`] : []),
    `platforms: [${platforms.join(", ")}]`,
    "media: []",
    "---",
    "",
    "",
  ].join("\n");
}

/** A file name for a post called `title`, without the ending. */
export function postSlug(title: string): string {
  const slug = title.normalize("NFKD").replace(/\p{Script=Latin}\p{M}+/gu, (s) => s[0]).normalize("NFC")
    .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  const short = slug.length <= 60 ? slug : slug.slice(0, 61).replace(/-[^-]*$/, "").slice(0, 60);
  return short || "post";
}

/* ---------- Limits ---------- */

export const titleOver = (post: Post, platform: PlatformId): boolean =>
  post.title.length > (PLATFORMS[platform].title?.value ?? Infinity);

/** Chosen platforms that cannot take the post as it is. Text that goes out
    as a thread is not among them. */
export function overLimit(post: Post): PlatformId[] {
  return post.platforms.filter((p) =>
    titleOver(post, p) || (!PLATFORMS[p].threads && measure(p, textFor(post, p)).over));
}

/** Chosen platforms where the post goes out as a thread. */
export function threadsOf(post: Post): Array<{ platform: PlatformId; posts: number }> {
  return post.platforms
    .filter((p) => PLATFORMS[p].threads)
    .map((platform) => ({ platform, posts: measure(platform, textFor(post, platform)).posts.length }))
    .filter((t) => t.posts > 1);
}
