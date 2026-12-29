/* ============================================================
   sparkBook · src/content/shots.ts
   Storyboards as text (`*.shots.md`): reading one, and changing one
   part of it without touching the rest.

   The file is scanned into lines with their offsets. Every change is
   a splice at those offsets, so comments, unknown fields, spacing and
   line endings outside the changed part are copied byte for byte.
   ============================================================ */

export interface Shot {
  name: string;
  size: string;
  move: string;
  /** Seconds as written in the file, or null when it says nothing usable. */
  duration: number | null;
  /** `duration`, or else the time the voiceover takes to say. */
  seconds: number;
  /** Path of the picture, relative to the storyboard. */
  frame: string;
  sound: string;
  /** Paragraphs are separated by one empty line, here and in `voice`. */
  action: string;
  voice: string;
  /** Fields this app has no use for. `key` is "" for a plain dash line. */
  extra: ShotField[];
}
export interface ShotField { key: string; value: string }

export interface Storyboard {
  title: string;
  aspect: string;
  target: number | null;
  notes: string;
  shots: Shot[];
}

export type ShotPatch = Partial<Omit<Shot, "seconds" | "extra">>;
export type BoardPatch = Partial<Omit<Storyboard, "shots">>;

export const DEFAULT_ASPECT = "9:16";
export const VOICE_WPM = 150;

/* ---------- Lines ---------- */

interface Line {
  text: string;
  start: number;
  /** Where the text ends and the line break begins. */
  end: number;
  /** Where the next line starts. */
  next: number;
}

type Kind = "blank" | "text" | "code" | "quote" | "shot" | "rule" | "comment";

function splitLines(raw: string): Line[] {
  const lines: Line[] = [];
  const breaks = /\r\n?|\n|$/g;
  for (let start = 0; start < raw.length; ) {
    breaks.lastIndex = start;
    const m = breaks.exec(raw)!;
    const next = m.index + m[0].length;
    lines.push({ text: raw.slice(start, m.index), start, end: m.index, next });
    start = next;
  }
  return lines;
}

/** What each line is. A comment or code block that never ends is text:
    otherwise one stray mark would hide every shot after it. */
function classify(lines: string[]): Kind[] {
  const kinds: Kind[] = [];
  const spanTo = (last: number, kind: Kind) => { while (kinds.length <= last) kinds.push(kind); };
  for (let i = 0; i < lines.length; i = kinds.length) {
    const text = lines[i];
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
      const end = lines.findIndex((l, j) => j > i && close.test(l));
      spanTo(Math.max(i, end), end > 0 ? "code" : "text");
    } else if (/^ {0,3}<!--/.test(text)) {
      const end = lines.findIndex((l, j) => j >= i && l.includes("-->"));
      spanTo(Math.max(i, end), end >= 0 ? "comment" : "text");
    } else {
      kinds.push(
        !text.trim() ? "blank"
        : /^ {0,3}>/.test(text) ? "quote"
        : /^ {0,3}##(?=\s|$)/.test(text) ? "shot"
        : /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(text) ? "rule"
        : "text",
      );
    }
  }
  return kinds;
}

const breakOf = (raw: string) => /\r\n?|\n/.exec(raw)?.[0] ?? "\n";
const toLines = (text: string) => text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd());
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const splice = (raw: string, from: number, to: number, text: string) => raw.slice(0, from) + text + raw.slice(to);

/* ---------- Paragraphs ---------- */

/** The fields with a meaning, in the order they are written, under the
    names people give them. The first name is ours, and wins from the rest. */
const NAMES = {
  size: ["size"],
  move: ["move"],
  duration: ["duration", "length", "time"],
  frame: ["frame", "image", "picture"],
  sound: ["sound"],
  voice: ["voice", "vo", "voiceover", "narration", "audio"],
  action: ["action", "visual", "description"],
};
type FieldKey = keyof typeof NAMES;
/** What is a paragraph or a quote as well as a field. */
type Part = "action" | "voice";
const FIELDS = Object.keys(NAMES) as FieldKey[];
const LINE_FIELDS = ["size", "move", "duration", "frame", "sound"] as const;
const isPart = (key: FieldKey | null): key is Part => key === "action" || key === "voice";

/** What a field is, or null for one this app has no use for. "time: night"
    says something else than how long a shot is. */
function fieldKey({ key, value }: ShotField): FieldKey | null {
  const name = key.toLowerCase();
  const found = FIELDS.find((k) => NAMES[k].includes(name)) ?? null;
  return found === "duration" && name !== "duration" && value && parseSeconds(value) === null ? null : found;
}

const DASH = /^( {0,3}[-*+][ \t]+)(.*?)[ \t]*$/;
const KEYED = /^([^:]+?)[ \t]*:(?:[ \t]+(.*))?$/;

function readDash(text: string): { key: string; value: string; lead: string } | null {
  const dash = DASH.exec(text);
  if (!dash) return null;
  const keyed = KEYED.exec(dash[2]);
  return keyed
    ? { key: keyed[1], value: keyed[2] ?? "", lead: dash[1] }
    : { key: "", value: dash[2], lead: dash[1] };
}
const namesField = (text: string) => {
  const dash = readDash(text);
  return dash !== null && fieldKey(dash) !== null;
};

const ESCAPED = /^(\s*)\\(?=[\\#>\-*+_<`~])/;
const unescapeLine = (text: string) => text.replace(ESCAPED, "$1");

/** `lines` as they go into the file, so that none of them is read as
    anything but text. Kinds in `allowed` may stand as they are. */
function escapeLines(lines: string[], allowed: Kind[]): string[] {
  const kinds = classify(lines);
  return lines.map((text, i) => {
    const plain = kinds[i] === "blank" || kinds[i] === "code" || allowed.includes(kinds[i]);
    const opens = kinds[i] === "text" && /^ {0,3}(<!--|```|~~~)/.test(text);
    if (plain || (kinds[i] === "text" && !opens && !ESCAPED.test(text) && !namesField(text))) return text;
    return text.replace(/^\s*/, "$&\\");
  });
}

/** A line below a field that still belongs to it. */
const CONTINUES = /^(?: {2,}|\t)/;
/** Text a field can hold: one paragraph, without an indent of its own. */
const fitsField = (text: string) => text.split("\n").every((l) => l && l === l.trim() && !/^(```|~~~)/.test(l));

/** The first line of `value` stands behind the name, the rest below it. */
function fieldText(value: string, lead: string, eol: string): string {
  const [first, ...rest] = value.split("\n");
  return [first, ...rest.map((l) => {
    const plain = classify([l])[0] === "text" && !DASH.test(l) && !ESCAPED.test(l) && !l.startsWith("<!--");
    return " ".repeat(lead.length) + (plain ? l : `\\${l}`);
  })].join(eol);
}

interface Paragraph { text: string; source: string[] }

/** Typed text as paragraphs. In the action a code block is one, blank
    lines and all. Behind the ">" of a voiceover nothing needs escaping. */
function paragraphs(text: string, part: Part): Paragraph[] {
  const lines = toLines(text);
  const kinds = part === "action" ? classify(lines) : lines.map((l): Kind => (l ? "text" : "blank"));
  const sources = part === "action" ? escapeLines(lines, []) : lines;
  const out: Paragraph[] = [];
  lines.forEach((line, i) => {
    if (kinds[i] === "blank") return;
    const last = i > 0 && kinds[i - 1] !== "blank" ? out[out.length - 1] : undefined;
    if (last) {
      last.text += `\n${line}`;
      last.source.push(sources[i]);
    } else {
      out.push({ text: line, source: [sources[i]] });
    }
  });
  return out;
}

/** Text as it reads back from the file: one empty line between paragraphs. */
export function tidyText(text: string): string {
  return paragraphs(text, "action").map((p) => p.text).join("\n\n");
}

/* ---------- The file ---------- */

interface Scan {
  raw: string;
  eol: string;
  lines: Line[];
  kinds: Kind[];
  /** Lines between the two `---`. */
  front: { from: number; to: number } | null;
  /** First line after the front matter. */
  body: number;
  /** Line of each shot's heading. */
  heads: number[];
}

function scan(raw: string, eol = breakOf(raw)): Scan {
  const lines = splitLines(raw);
  const closes = (l: Line, i: number) => i > 0 && /^(---|\.\.\.)\s*$/.test(l.text);
  const close = /^\uFEFF?---\s*$/.test(lines[0]?.text ?? "") ? lines.findIndex(closes) : -1;
  const body = close + 1;
  const kinds: Kind[] = [
    ...lines.slice(0, body).map((): Kind => "rule"),
    ...classify(lines.slice(body).map((l) => l.text)),
  ];
  const heads = kinds.flatMap((k, i) => (k === "shot" ? [i] : []));
  return { raw, eol, lines, kinds, front: close > 0 ? { from: 1, to: close } : null, body, heads };
}

interface Field extends ShotField {
  line: number;
  /** Line after the last one of its value. */
  to: number;
  lead: string;
}
/** Consecutive lines of action or of voiceover. */
interface Block { from: number; to: number; text: string }

interface Section {
  head: number;
  /** Line after the heading and the fields. */
  body: number;
  /** Line after the last one with something in it; the gap follows. */
  tail: number;
  /** Line after the shot. */
  end: number;
  fields: Field[];
}

function sectionOf(s: Scan, index: number): Section {
  const head = s.heads[index];
  const end = s.heads[index + 1] ?? s.lines.length;
  const isGap = (i: number) => s.kinds[i] === "blank" || s.kinds[i] === "rule";
  let tail = end;
  while (tail > head + 1 && isGap(tail - 1)) tail--;

  let from = head + 1;
  while (from < tail && s.kinds[from] === "blank") from++;
  const fields: Field[] = [];
  for (let i = from; i < tail && s.kinds[i] === "text"; ) {
    const dash = readDash(s.lines[i].text);
    if (!dash) break;
    const value = [dash.value];
    let to = i + 1;
    for (; to < tail && s.kinds[to] === "text"; to++) {
      const { text } = s.lines[to];
      if (!CONTINUES.test(text) || DASH.test(text)) break;
      value.push(unescapeLine(text.trim()));
    }
    const breaks = isPart(fieldKey(dash)) ? "\n" : " ";
    fields.push({ ...dash, value: value.filter(Boolean).join(breaks), line: i, to });
    i = to;
  }
  // Below an empty line a list is as likely to be part of the action.
  const ours = from === head + 1 || fields.some((f) => fieldKey(f) !== null);
  if (!ours) fields.length = 0;
  return { head, body: fields[fields.length - 1]?.to ?? head + 1, tail, end, fields };
}

const quoted = (text: string) => text.replace(/^ {0,3}> ?/, "").trimEnd();

function blocksOf(s: Scan, section: Section, part: Part): Block[] {
  const lineText = (i: number): string | null => {
    const { text } = s.lines[i];
    const kind = s.kinds[i];
    if (part === "voice") return kind === "quote" ? quoted(text) || null : null;
    return kind === "text" ? unescapeLine(text.trimEnd()) : kind === "code" ? text.trimEnd() : null;
  };
  const blocks: Block[] = [];
  for (let i = section.body; i < section.tail; i++) {
    const text = lineText(i);
    if (text === null) continue;
    const last = blocks[blocks.length - 1];
    if (last?.to === i) {
      last.text += `\n${text}`;
      last.to = i + 1;
    } else {
      blocks.push({ from: i, to: i + 1, text });
    }
  }
  return blocks;
}

/** Marks, space, name. A run of "#" at the end is decoration. */
const HEADING = /^( {0,3}##)([ \t]*)(?:#+|(.*?)(?:[ \t]+#+)?)[ \t]*$/;

const headingOf = (s: Scan, index: number) => HEADING.exec(s.lines[s.heads[index]].text)![3] ?? "";

function fieldNamed(section: Section, key: FieldKey): Field | undefined {
  const rank = (f: Field) => NAMES[key].indexOf(f.key.toLowerCase());
  return section.fields.filter((f) => fieldKey(f) === key).sort((a, b) => rank(a) - rank(b))[0];
}

/* ---------- Numbers in headings ---------- */

interface OwnNumber {
  /** "Shot " in "Shot 2: Demo". */
  label: string;
  digits: string;
  /** ":" in "Shot 2: Demo". */
  mark: string;
  /** Characters before the name. */
  length: number;
}

/** The number a heading brings along, as in "1. Hook" and "Scene 3 - Demo".
    "3 ways to win" and "1.5x zoom" are names. */
function ownNumber(heading: string): OwnNumber | null {
  const m = /^((?:(?:shot|scene)[ \t]+)?)(\d{1,3})(?:([ \t]*[.):\-–—])(?=[ \t]|$)|$)[ \t]*/i.exec(heading);
  if (!m || (!m[1] && !m[3])) return null;
  return { label: m[1], digits: m[2], mark: m[3] ?? "", length: m[0].length };
}

/** `name` behind the number of its heading. */
const numbered = (number: string, mark: string, name: string) => (
  name ? `${number}${mark || ":"} ${name}` : number + mark
);

/** `next`, the shots of `raw` in another order or number, with the numbers
    of its headings in order if those of `raw` were. */
function keepNumbers(raw: string, next: string): string {
  const s = scan(raw);
  const digits = s.heads.map((_, i) => ownNumber(headingOf(s, i))?.digits ?? "");
  if (!digits[0]) return next;
  const first = Number(digits[0]);
  const width = digits[0].startsWith("0") ? digits[0].length : 0;
  const numberAt = (i: number) => String(first + i).padStart(width, "0");
  // One heading alone is in order when it starts from the beginning.
  if (digits.some((d, i) => d !== numberAt(i)) || (digits.length === 1 && first > 1)) return next;

  const like = ownNumber(headingOf(s, 0))!;
  const out = scan(next);
  return out.heads.reduceRight((text, head, i) => {
    const line = out.lines[head];
    const [, marks, space, heading = ""] = HEADING.exec(line.text)!;
    const from = line.start + marks.length + space.length;
    const own = ownNumber(heading);
    if (own) return splice(text, from + own.label.length, from + own.label.length + own.digits.length, numberAt(i));
    const named = numbered(like.label + numberAt(i), like.mark, heading);
    return splice(text, from, from + heading.length, (space ? "" : " ") + named);
  }, next);
}

/* ---------- Lengths ---------- */

/** Seconds in "3", "2.5", "4s", "1:05" or "1:05.5". Null when it is no length. */
export function parseSeconds(text: string): number | null {
  const m = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:[.,]\d+)?)\s*(?:s|sec|secs|seconds?)?$/i.exec(text.trim());
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3].replace(",", "."));
  return n > 0 ? n : null;
}

const round = (n: number, places = 2) => Number(n.toFixed(places));

function clock(seconds: number): string {
  const n = round(seconds);
  const [whole, part] = String(round(n % 60)).split(".");
  return `${Math.floor(n / 60)}:${whole.padStart(2, "0")}${part ? `.${part}` : ""}`;
}

/** A length as people read it: "2.5s", and from a minute on "1:05". */
export function formatLength(seconds: number): string {
  return round(seconds) < 60 ? `${round(seconds)}s` : clock(seconds);
}

/** Seconds the text takes to say. */
export function spokenSeconds(text: string, wpm = VOICE_WPM): number {
  return round((countWords(text) * 60) / wpm, 3);
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/* ---------- Reading ---------- */

export function parseShots(raw: string): Storyboard {
  const s = scan(raw);
  const front = (key: string) => frontEntry(s, key)?.value ?? "";
  return {
    title: front("title"),
    aspect: front("aspect") || DEFAULT_ASPECT,
    target: parseSeconds(front("target")),
    notes: notesOf(s).text,
    shots: s.heads.map((_, i) => readShot(s, i)),
  };
}

function readShot(s: Scan, index: number): Shot {
  const section = sectionOf(s, index);
  const written = {
    action: blocksOf(s, section, "action").map((b) => b.text).join("\n\n"),
    voice: blocksOf(s, section, "voice").map((b) => b.text).join("\n\n"),
  };
  // A paragraph of the shot itself goes before a field that says the same.
  const field = (key: FieldKey) => (isPart(key) && written[key] ? undefined : fieldNamed(section, key));
  const value = (key: FieldKey) => field(key)?.value ?? "";
  const duration = parseSeconds(value("duration"));
  const voice = written.voice || value("voice");
  const heading = headingOf(s, index);
  return {
    name: heading.slice(ownNumber(heading)?.length ?? 0).replace(/(^|\s)\\(#+)$/, "$1$2"),
    size: value("size"),
    move: value("move"),
    duration,
    seconds: duration ?? spokenSeconds(voice),
    frame: value("frame"),
    sound: value("sound"),
    action: written.action || value("action"),
    voice,
    extra: section.fields
      .filter((f) => {
        const key = fieldKey(f);
        return !key || (field(key) !== f && !(isPart(key) && !f.value));
      })
      .map(({ key, value }) => ({ key, value })),
  };
}

/* ---------- Changing a shot ---------- */

export function patchShot(raw: string, index: number, patch: ShotPatch): string {
  return patchShotAs(raw, index, patch, breakOf(raw));
}

function patchShotAs(raw: string, index: number, patch: ShotPatch, eol: string): string {
  if (scan(raw).heads[index] === undefined) return raw;
  let out = raw;
  if (patch.name !== undefined) out = patchName(scan(out, eol), index, oneLine(patch.name));
  for (const key of LINE_FIELDS) {
    const value = patch[key];
    if (value === undefined) continue;
    const s = scan(out, eol);
    out = key === "duration"
      ? patchDuration(s, index, value as number | null)
      : patchField(s, index, key, oneLine(value as string));
  }
  for (const part of ["action", "voice"] as const) {
    const text = patch[part];
    if (text !== undefined) out = patchPart(scan(out, eol), index, part, text);
  }
  return out;
}

function patchName(s: Scan, index: number, typed: string): string {
  const line = s.lines[s.heads[index]];
  const [, marks, space, old = ""] = HEADING.exec(line.text)!;
  const own = ownNumber(old);
  const before = old.slice(0, own?.length ?? 0);
  const name = own ? typed.slice(ownNumber(typed)?.length ?? 0) : typed;
  if (readShot(s, index).name === name) return s.raw;
  const from = line.start + marks.length + space.length;
  const written = name.replace(/(^|\s)(#+)$/, "$1\\$2");
  let text = written;
  // "1." can be a number, or as much as there is yet of "1.5x zoom".
  if (own && !typed.startsWith(before)) {
    text = written && /\s$/.test(before)
      ? before + written
      : numbered(own.label + own.digits, own.mark, written);
  } else if (own) {
    text = typed.slice(0, typed.length - name.length) + written;
  }
  return splice(s.raw, from, old ? from + old.length : line.end, (space ? "" : " ") + text);
}

function patchDuration(s: Scan, index: number, seconds: number | null): string {
  const old = fieldNamed(sectionOf(s, index), "duration")?.value ?? "";
  const next = seconds !== null && seconds > 0 ? round(seconds, 3) : null;
  const was = parseSeconds(old);
  if (next === was) return s.raw;
  const unit = was === null ? "" : /\s*[a-z]*$/i.exec(old)![0];
  return patchField(s, index, "duration", next === null ? "" : old.includes(":") ? clock(next) : next + unit);
}

/** Change the action or the voiceover in the form it has. Without one, a
    shot goes along with the others in the file. */
function patchPart(s: Scan, index: number, part: Part, text: string): string {
  const next = paragraphs(text, part);
  const section = sectionOf(s, index);
  const field = fieldNamed(section, part);
  if (blocksOf(s, section, part).length || (!field && !(next.length && mostlyFields(s, part)))) {
    return patchBlocks(s, index, part, next);
  }
  const value = next.map((p) => p.text).join("\n\n");
  if (!value || fitsField(value)) return patchField(s, index, part, value);
  const without = field ? patchField(s, index, part, "") : s.raw;
  return patchBlocks(scan(without, s.eol), index, part, next);
}

function mostlyFields(s: Scan, part: Part): boolean {
  let more = 0;
  s.heads.forEach((_, i) => {
    const section = sectionOf(s, i);
    if (blocksOf(s, section, part).length) more--;
    else if (fieldNamed(section, part)?.value) more++;
  });
  return more > 0;
}

function patchField(s: Scan, index: number, key: FieldKey, value: string): string {
  const section = sectionOf(s, index);
  const { fields, head } = section;
  const field = fieldNamed(section, key);
  if ((field?.value ?? "") === value) return s.raw;
  const rank = (f: Field) => { const k = fieldKey(f); return k ? FIELDS.indexOf(k) : -1; };

  if (field) {
    const line = s.lines[field.line];
    const last = s.lines[field.to - 1];
    // A list below an empty line counts as fields for as long as one of
    // them is ours, so the last of ours stays, empty.
    const anchor = fields[0].line > head + 1 && fields.length > 1 && fields.every((f) => f === field || rank(f) < 0);
    if (!value && !anchor) {
      return last.next > last.end
        ? splice(s.raw, line.start, last.next, "")
        : splice(s.raw, s.lines[field.line - 1].end, last.end, "");
    }
    const [name, space] = /^[^:]*:([ \t]*)/.exec(line.text)!;
    const inline = name.length < line.text.length;
    const from = line.start + name.length - (inline ? 0 : space.length);
    const to = last.start + last.text.replace(/[ \t]+$/, "").length;
    const text = fieldText(value, field.lead, s.eol);
    return splice(s.raw, from, to, inline || !value ? text : ` ${text}`);
  }

  const known = fields.filter((f) => rank(f) >= 0);
  const before = known.filter((f) => rank(f) < FIELDS.indexOf(key)).pop();
  const after = known[0] ?? fields[0];
  const lead = (before ?? after)?.lead ?? "- ";
  const text = `${lead}${nameIn(s, key)}: ${fieldText(value, lead, s.eol)}`;
  if (!before && after) {
    const { start } = s.lines[after.line];
    return splice(s.raw, start, start, text + s.eol);
  }
  const at = before ? before.to - 1 : head;
  const crowded = !fields.length && s.kinds[at + 1] !== undefined && s.kinds[at + 1] !== "blank";
  return splice(s.raw, s.lines[at].end, s.lines[at].end, s.eol + text + (crowded ? s.eol : ""));
}

/** The name the file gives a field, from the first shot that has it. */
function nameIn(s: Scan, key: FieldKey): string {
  for (let i = 0; i < s.heads.length; i++) {
    const field = fieldNamed(sectionOf(s, i), key);
    if (field) return field.key;
  }
  return key;
}

/**
 * Turn the paragraphs of the action or the voiceover into `next`. The two
 * can alternate in the file, so only the paragraphs that differ are
 * replaced, each where it stands.
 */
function patchBlocks(s: Scan, index: number, part: Part, next: Paragraph[]): string {
  const section = sectionOf(s, index);
  const old = blocksOf(s, section, part);
  let same = 0;
  while (same < old.length && same < next.length && old[same].text === next[same].text) same++;
  let tail = 0;
  while (
    tail < old.length - same && tail < next.length - same
    && old[old.length - 1 - tail].text === next[next.length - 1 - tail].text
  ) tail++;
  const stale = old.slice(same, old.length - tail);
  const fresh = next.slice(same, next.length - tail);
  if (!stale.length && !fresh.length) return s.raw;

  const { lines, kinds, eol } = s;
  const write = (p: Paragraph) => (
    part === "action" ? p.source : p.source.map((l) => (l ? `> ${l}` : ">"))
  ).join(eol);
  const joint = part === "action" ? eol + eol : `${eol}>${eol}`;
  const isEmpty = (i: number) => kinds[i] === "blank" || (kinds[i] === "quote" && !quoted(lines[i].text));
  const contentBefore = (i: number) => { let j = i - 1; while (j > section.head && isEmpty(j)) j--; return j; };

  // Right below the fields, text with an indent would go on with the last one.
  const placed = (line: number, text: string) => (
    section.fields.length && line === section.body && CONTINUES.test(text) ? eol + text : text
  );

  const edits: Array<{ from: number; to: number; text: string }> = [];
  const kept = Math.min(stale.length, fresh.length);
  const added = fresh.slice(kept).map(write);
  for (let i = 0; i < kept; i++) {
    const text = [write(fresh[i]), ...(i === kept - 1 ? added : [])].join(joint);
    edits.push({ from: lines[stale[i].from].start, to: lines[stale[i].to - 1].end, text: placed(stale[i].from, text) });
  }
  const gone: Array<{ from: number; to: number }> = [];
  for (const { from, to } of stale.slice(kept)) {
    const last = gone[gone.length - 1];
    if (last && contentBefore(from) === last.to - 1) last.to = to;
    else gone.push({ from, to });
  }
  for (const { from, to } of gone) {
    let after = to;
    while (after < section.tail && isEmpty(after)) after++;
    const openQuote = from > section.body && kinds[from - 1] === "quote" && isEmpty(from - 1);
    // What stood on either side must not run together.
    const gap = after < section.tail && after === to ? eol : "";
    if (after >= section.tail || openQuote) {
      edits.push({ from: lines[contentBefore(from)].end, to: lines[to - 1].end, text: gap });
    } else if (from > section.head + 1 && isEmpty(from - 1)) {
      edits.push({ from: lines[from].start, to: lines[after].start, text: "" });
    } else {
      edits.push({ from: lines[from].start, to: lines[to - 1].next, text: gap });
    }
  }
  if (!kept && added.length) {
    const above = old[same - 1];
    const below = old[same];
    if (above) {
      const at = lines[above.to - 1].end;
      edits.push({ from: at, to: at, text: joint + added.join(joint) });
    } else if (below) {
      const at = lines[below.from].start;
      edits.push({ from: at, to: at, text: placed(below.from, added.join(joint)) + joint });
    } else {
      const line = part === "action" ? section.body - 1 : section.tail - 1;
      const crowded = kinds[line + 1] !== undefined && kinds[line + 1] !== "blank";
      const at = lines[line].end;
      edits.push({ from: at, to: at, text: eol + eol + added.join(joint) + (crowded ? eol : "") });
    }
  }
  return edits.sort((a, b) => b.from - a.from).reduce((raw, e) => splice(raw, e.from, e.to, e.text), s.raw);
}

/* ---------- Adding, moving and removing shots ---------- */

/* A shot is its text and the gap below it: empty lines and rules. Gaps
   belong to the place and not to the shot, so moving a shot there and
   back gives the same file, and the end of the file keeps its shape. */
interface Split { head: string; items: Array<{ text: string; gap: string }>; eol: string }

function splitShots(raw: string): Split {
  const s = scan(raw);
  const at = (line: number) => s.lines[line]?.start ?? raw.length;
  const items = s.heads.map((_, i) => {
    const { head, tail, end } = sectionOf(s, i);
    const cut = s.lines[tail - 1].end;
    return { text: raw.slice(at(head), cut), gap: raw.slice(cut, at(end)) };
  });
  return { head: raw.slice(0, s.heads.length ? at(s.heads[0]) : raw.length), items, eol: s.eol };
}

const joinShots = ({ head, items }: Split) => head + items.map((i) => i.text + i.gap).join("");

function insertText(split: Split, at: number, text: string): string {
  const { head, items, eol } = split;
  if (!items.length) {
    const ended = /[\r\n]$/.test(head);
    const spaced = !head.trim() || /(\r\n|\r|\n)[ \t]*(\r\n|\r|\n)$/.test(head);
    return head + (spaced ? "" : ended ? eol : eol + eol) + text + eol;
  }
  const place = Math.max(0, Math.min(items.length, at));
  if (place === items.length) {
    const last = items[place - 1];
    items.push({ text, gap: last.gap });
    last.gap = eol + eol;
  } else {
    items.splice(place, 0, { text, gap: eol + eol });
  }
  return joinShots(split);
}

export function insertShot(raw: string, at: number, shot: ShotPatch = {}): string {
  return insertShots(raw, at, [shot]);
}

export function insertShots(raw: string, at: number, shots: ShotPatch[]): string {
  return keepNumbers(raw, shots.reduce((text, shot, i) => {
    const split = splitShots(text);
    return insertText(split, at + i, patchShotAs("##", 0, shot, split.eol));
  }, raw));
}

export function duplicateShot(raw: string, index: number): string {
  const split = splitShots(raw);
  const item = split.items[index];
  return item ? keepNumbers(raw, insertText(split, index + 1, item.text)) : raw;
}

export function moveShot(raw: string, from: number, to: number): string {
  const split = splitShots(raw);
  const { items } = split;
  if (from === to || !items[from] || !items[to]) return raw;
  const texts = items.map((i) => i.text);
  texts.splice(to, 0, ...texts.splice(from, 1));
  return keepNumbers(raw, joinShots({ ...split, items: items.map(({ gap }, i) => ({ text: texts[i], gap })) }));
}

export function removeShot(raw: string, index: number): string {
  const split = splitShots(raw);
  const { items } = split;
  if (!items[index]) return raw;
  if (index === items.length - 1 && index > 0) items[index - 1].gap = items[index].gap;
  items.splice(index, 1);
  return keepNumbers(raw, joinShots(split));
}

/* ---------- The board itself ---------- */

interface FrontEntry { value: string; from: number; to: number; line: Line; quote: string }

function frontEntry(s: Scan, key: string): FrontEntry | null {
  if (!s.front) return null;
  for (const line of s.lines.slice(s.front.from, s.front.to)) {
    const m = /^([^\s#:][^:]*?)([ \t]*:)(?=[ \t]|$)([ \t]*)/.exec(line.text);
    if (m?.[1].toLowerCase() !== key) continue;
    const from = line.start + m[0].length;
    const rest = line.text.slice(m[0].length);
    const literal = /^"((?:[^"\\]|\\.)*)"|^'((?:[^']|'')*)'/.exec(rest);
    if (literal) {
      const value = literal[1] !== undefined
        ? literal[1].replace(/\\(["\\])/g, "$1")
        : literal[2].replace(/''/g, "'");
      return { value, from, to: from + literal[0].length, line, quote: literal[0][0] };
    }
    const plain = rest.replace(/(^|\s)#.*$/, "").trimEnd();
    return { value: plain, from, to: from + plain.length, line, quote: "" };
  }
  return null;
}

/** `value` as a YAML scalar: plain when that is safe and the file does the same. */
function scalar(value: string, quote: string): string {
  const unsafe = /^[\s\-?:,[\]{}#&*!|>'"%@`]|:(\s|$)|\s#|^(true|false|null|yes|no|on|off|~)$/i.test(value);
  if (quote === "'") return `'${value.replace(/'/g, "''")}'`;
  return quote || unsafe ? `"${value.replace(/[\\"]/g, "\\$&")}"` : value;
}

export function patchBoard(raw: string, patch: BoardPatch): string {
  let out = raw;
  const { title, aspect, target, notes } = patch;
  if (title !== undefined) out = patchFront(out, "title", oneLine(title));
  if (aspect !== undefined && aspect !== parseShots(out).aspect) out = patchFront(out, "aspect", oneLine(aspect));
  if (target !== undefined && target !== parseShots(out).target) {
    out = patchFront(out, "target", target ? String(round(target)) : "");
  }
  return notes === undefined ? out : patchNotes(out, notes);
}

function patchFront(raw: string, key: string, value: string): string {
  const s = scan(raw);
  const entry = frontEntry(s, key);
  if ((entry?.value ?? "") === value) return raw;
  if (entry) {
    if (!value) return splice(raw, entry.line.start, entry.line.next, "");
    const text = scalar(value, entry.quote);
    return splice(raw, entry.from, entry.to, /\s/.test(raw[entry.from - 1]) ? text : ` ${text}`);
  }
  const text = `${key}: ${key === "title" ? scalar(value, "") : value}${s.eol}`;
  if (s.front) {
    const at = s.lines[s.front.to].start;
    return splice(raw, at, at, text);
  }
  const at = raw.startsWith("\uFEFF") ? 1 : 0;
  return splice(raw, at, at, `---${s.eol}${text}---${s.eol}${raw.length > at ? s.eol : ""}`);
}

function notesOf(s: Scan): { from: number; to: number; text: string } {
  const end = s.heads[0] ?? s.lines.length;
  let from = s.body;
  while (from < end && s.kinds[from] === "blank") from++;
  let to = end;
  while (to > from && s.kinds[to - 1] === "blank") to--;
  const text = s.lines.slice(from, to)
    .map((l, i) => (s.kinds[from + i] === "code" ? l.text : unescapeLine(l.text)).trimEnd())
    .join("\n");
  return { from, to, text };
}

function patchNotes(raw: string, notes: string): string {
  const s = scan(raw);
  const old = notesOf(s);
  const lines = toLines(notes);
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  if (lines.join("\n") === old.text) return raw;

  const source = escapeLines(lines, ["quote", "rule", "comment"]);
  // The first line of a file without front matter would open some.
  if (!s.front && /^---\s*$/.test(source[0] ?? "")) source[0] = `\\${source[0]}`;
  const text = source.join(s.eol);
  const start = (line: number) => s.lines[line]?.start ?? raw.length;
  if (old.to > old.from) {
    return text
      ? splice(raw, start(old.from), s.lines[old.to - 1].end, text)
      : splice(raw, start(old.from), start(s.heads[0] ?? s.lines.length), "");
  }
  const above = raw.slice(0, start(s.body));
  const below = raw.slice(start(s.heads[0] ?? s.lines.length));
  return above + (above.trim() ? s.eol : "") + text + s.eol + (below ? s.eol + below : "");
}

export function newStoryboard({ title, aspect = DEFAULT_ASPECT }: { title: string; aspect?: string }): string {
  return `---\ntitle: ${scalar(oneLine(title), "")}\naspect: ${aspect}\n---\n`;
}

/** One shot per paragraph of a script, or per line when it has no empty
    lines. Each is named after its first words. */
export function shotsFromScript(script: string): ShotPatch[] {
  const text = script.replace(/\r\n?/g, "\n").trim();
  const parts = text.split(/\n\s*\n/.test(text) ? /\n\s*\n/ : /\n/);
  return parts.map((p) => p.trim()).filter(Boolean).map((voice) => ({
    name: voice.split(/\s+/).slice(0, 4).join(" ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""),
    voice,
  }));
}

/* ---------- Timing ---------- */

export const totalSeconds = (board: Storyboard) => round(board.shots.reduce((n, s) => n + s.seconds, 0), 3);

/** When each shot starts, in seconds. */
export function startTimes(shots: readonly Shot[]): number[] {
  let at = 0;
  return shots.map((s) => {
    const start = at;
    at = round(at + s.seconds, 3);
    return start;
  });
}

export interface Cue { start: number; end: number; text: string; shot: number }

/** Two lines of 42 characters, the usual limit for subtitles. */
const CUE_LINE = 42;
const CUE_MAX = CUE_LINE * 2;

/** The voiceover in pieces that can be read at a glance. The pieces of a
    shot share its time by their number of words. */
export function cuesOf(board: Storyboard): Cue[] {
  const starts = startTimes(board.shots);
  return board.shots.flatMap((s, shot) => {
    const pieces = s.seconds > 0 ? cuePieces(oneLine(s.voice)) : [];
    const words = pieces.map((p) => p.split(" ").length);
    const all = words.reduce((a, b) => a + b, 0);
    let said = 0;
    return pieces.map((text, i) => {
      const start = round(starts[shot] + (s.seconds * said) / all, 3);
      said += words[i];
      return { start, end: round(starts[shot] + (s.seconds * said) / all, 3), text, shot };
    });
  });
}

function cuePieces(text: string): string[] {
  if (!text) return [];
  if (text.length <= CUE_MAX) return [text];
  const sentences = text.match(/.+?[.!?…]+["'”’)]*(?=\s|$)|.+$/g)!.map((s) => s.trim());
  return sentences.flatMap((sentence) => {
    let parts = Math.ceil(sentence.length / CUE_MAX);
    for (;;) {
      const lines = fill(sentence, Math.ceil(sentence.length / parts) + 8);
      if (lines.every((l) => l.length <= CUE_MAX) || parts > sentence.length) return lines;
      parts++;
    }
  });
}

function fill(text: string, width: number): string[] {
  return text.split(" ").reduce<string[]>((lines, word) => {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + word.length < width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
    return lines;
  }, []);
}

/* ---------- Exports ---------- */

export function toVoiceover(board: Storyboard): string {
  const text = board.shots.map((s) => s.voice).filter(Boolean).join("\n\n");
  return text && `${text}\n`;
}

export function toCsv(board: Storyboard): string {
  const extra = [...new Set(board.shots.flatMap((s) => s.extra.map((f) => f.key)))];
  const starts = startTimes(board.shots);
  const rows: Array<Array<string | number>> = [
    ["Shot", "Name", "Start", "Length", "Size", "Move", "Action", "Voiceover", "Sound", "Frame", ...extra.map((k) => k || "Other")],
    ...board.shots.map((s, i) => [
      i + 1, s.name, starts[i], s.seconds, s.size, s.move, s.action, s.voice, s.sound, s.frame,
      ...extra.map((key) => s.extra.filter((f) => f.key === key).map((f) => f.value).join("\n")),
    ]),
  ];
  const cell = (v: string | number) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return rows.map((r) => `${r.map(cell).join(",")}\r\n`).join("");
}

export function toSrt(board: Storyboard): string {
  return cuesOf(board).map((c, i) => {
    const lines = c.text.length > CUE_LINE ? balance(c.text) : c.text;
    return `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${lines}\n`;
  }).join("\n");
}

/** Break `text` at the space nearest its middle. */
function balance(text: string): string {
  const middle = text.length / 2;
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index!);
  if (!spaces.length) return text;
  const at = spaces.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
  return `${text.slice(0, at)}\n${text.slice(at + 1)}`;
}

function srtTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, width = 2) => String(Math.floor(n)).padStart(width, "0");
  return `${pad(ms / 3_600_000)}:${pad((ms / 60_000) % 60)}:${pad((ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}
