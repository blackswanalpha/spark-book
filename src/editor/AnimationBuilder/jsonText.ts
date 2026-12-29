/* ============================================================
   sparkBook · src/editor/AnimationBuilder/jsonText.ts
   Edits to JSON as text.

   JSON.stringify writes only what it is given, in a layout of its
   own. Here an edit names the members it changes, and every other
   character of the file, known or not, is carried over.
   ============================================================ */

interface JsonItem {
  /** Set for the members of an object. */
  key?: string;
  start: number;
  value: JsonNode;
}

export interface JsonNode {
  start: number;
  end: number;
  /** Members or elements. Undefined for a string, a number and the like. */
  items?: JsonItem[];
  isArray: boolean;
  /** Written on one line, or inside something that is. */
  inline: boolean;
}

/** An element of an edited list: one that was there, new text, or both
    for one that was there and has changed. */
export interface ListEntry { at?: number; text?: string }

export class JsonText {
  readonly root: JsonNode;
  private readonly eol: string;
  private readonly unit: string;
  private readonly colon: string;

  /** `text` must be valid JSON. */
  constructor(readonly text: string) {
    this.root = this.read(this.skipSpace(0), false);
    this.eol = text.includes("\r\n") ? "\r\n" : "\n";
    const first = this.root.items?.[0];
    this.unit = first && !this.root.inline ? this.lineIndent(first.start) : "";
    this.colon = first?.key === undefined ? ": " : text.slice(this.stringEnd(first.start), first.value.start);
  }

  /** The value of `key`. The last one counts when there are several, as in JSON.parse. */
  get(node: JsonNode | undefined, key: string): JsonNode | undefined {
    return node?.isArray ? undefined : node?.items?.filter((i) => i.key === key).at(-1)?.value;
  }

  slice(node: JsonNode): string {
    return this.text.slice(node.start, node.end);
  }

  /** `node`, an object, with the text of some values set. Undefined removes the member. */
  withMembers(node: JsonNode, changes: Record<string, string | undefined>): string {
    const items = node.items ?? [];
    const entries: ListEntry[] = [];
    items.forEach((item, at) => {
      if (!Object.hasOwn(changes, item.key!)) { entries.push({ at }); return; }
      const value = changes[item.key!];
      if (value === undefined) return;
      const counts = item.value === this.get(node, item.key!);
      entries.push(counts ? { at, text: this.text.slice(item.start, item.value.start) + value } : { at });
    });
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined && !items.some((i) => i.key === key)) {
        entries.push({ text: JSON.stringify(key) + this.colon + value });
      }
    }
    return this.withItems(node, entries);
  }

  /** `node` holding `entries` in place of what it holds now. */
  withItems(node: JsonNode, entries: ListEntry[]): string {
    const { text } = this;
    const items = node.items ?? [];
    const open = text[node.start], close = text[node.end - 1];
    if (!entries.length) return items.length ? open + close : this.slice(node);

    let lead: string, tail: string;
    if (items.length) {
      lead = text.slice(node.start + 1, items[0].start);
      tail = text.slice(items.at(-1)!.value.end, node.end - 1);
    } else {
      lead = node.inline || !this.unit ? "" : this.eol + this.itemIndent(node);
      tail = lead && this.eol + this.lineIndent(node.start);
    }
    const gap = (i: number) => text.slice(items[i].value.end, items[i + 1].start);
    const usual = items.length > 1 ? gap(items.length - 2) : `,${lead || this.space}`;

    let out = open + lead;
    entries.forEach((entry, i) => {
      if (i > 0) {
        const last = entries[i - 1].at;
        out += last !== undefined && entry.at === last + 1 ? gap(last) : usual;
      }
      out += entry.text ?? text.slice(items[entry.at!].start, items[entry.at!].value.end);
    });
    return out + tail + close;
  }

  /** The text of a new value to put in `inside`, laid out like `example`. */
  print(value: unknown, inside: JsonNode, example?: JsonNode): string {
    return this.layOut(value, this.itemIndent(inside), inside.inline || !this.unit, example);
  }

  private layOut(value: unknown, indent: string, inline: boolean, example?: JsonNode): string {
    if (typeof value !== "object" || value === null) return JSON.stringify(value);
    const isArray = Array.isArray(value);
    const like = example?.items?.length ? example : undefined;
    const flat = inline || (like?.inline ?? false);
    const parts = Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => {
      const text = this.layOut(v, indent + this.unit, flat, isArray ? like?.items![0].value : this.get(like, key));
      return isArray ? text : JSON.stringify(key) + this.colon + text;
    });
    const [open, close] = isArray ? "[]" : "{}";
    if (!parts.length) return open + close;
    if (!flat) {
      const line = this.eol + indent;
      return open + line + this.unit + parts.join(`,${line}${this.unit}`) + line + close;
    }
    const pad = like ? this.text.slice(like.start + 1, like.items![0].start).replace(/[\r\n]\s*/, "") : "";
    return open + pad + parts.join(`,${this.space}`) + pad + close;
  }

  /** What follows a comma on one line. */
  private get space(): string {
    return this.colon.endsWith(" ") ? " " : "";
  }

  private lineIndent(at: number): string {
    return /^[ \t]*/.exec(this.text.slice(this.text.lastIndexOf("\n", at - 1) + 1, at))![0];
  }

  private itemIndent(node: JsonNode): string {
    return node.items?.length && !node.inline
      ? this.lineIndent(node.items[0].start)
      : this.lineIndent(node.start) + this.unit;
  }

  private read(start: number, inline: boolean): JsonNode {
    const { text } = this;
    const open = text[start];
    if (open !== "{" && open !== "[") {
      let end = open === '"' ? this.stringEnd(start) : start;
      while (open !== '"' && end < text.length && !/[\s,\]}]/.test(text[end])) end++;
      return { start, end, isArray: false, inline };
    }
    const isArray = open === "[";
    const items: JsonItem[] = [];
    let at = this.skipSpace(start + 1);
    const oneLine = inline || (!/[\]}]/.test(text[at]) && !text.slice(start, at).includes("\n"));
    while (text[at] !== "]" && text[at] !== "}") {
      const from = at;
      let key: string | undefined;
      if (!isArray) {
        const keyEnd = this.stringEnd(at);
        key = JSON.parse(text.slice(at, keyEnd)) as string;
        at = this.skipSpace(this.skipSpace(keyEnd) + 1);
      }
      const value = this.read(at, oneLine);
      items.push({ key, start: from, value });
      at = this.skipSpace(value.end);
      if (text[at] === ",") at = this.skipSpace(at + 1);
    }
    return { start, end: at + 1, items, isArray, inline: oneLine };
  }

  private skipSpace(at: number): number {
    while (at < this.text.length && /\s/.test(this.text[at])) at++;
    return at;
  }

  /** Past the closing quote. An image can be megabytes of one string, so
      this looks for quotes and does not walk the characters. */
  private stringEnd(start: number): number {
    for (let quote = start + 1; ; quote++) {
      quote = this.text.indexOf('"', quote);
      let slash = quote;
      while (this.text[slash - 1] === "\\") slash--;
      if ((quote - slash) % 2 === 0) return quote + 1;
    }
  }
}
