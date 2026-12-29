/* ============================================================
   sparkBook · src/content/platforms.ts

   What each social platform allows, and how it counts.

   Every limit names where it comes from. `confirmed: false` means the
   platform publishes no figure, or its own page could not be opened, and
   the number is what others report. All were checked on CHECKED.
   ============================================================ */

export const CHECKED = "2026-12-29";

export const PLATFORM_IDS = [
  "x", "linkedin", "instagram", "threads", "bluesky", "tiktok", "youtube", "facebook",
] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export interface Fact<T> {
  value: T;
  source: string;
  confirmed: boolean;
  note?: string;
}

/** Width divided by height. */
export interface Ratios { min: number; max: number }

export type MarkKind = "link" | "mention" | "hashtag";

export interface Platform {
  name: string;
  icon: string;
  text: Fact<number>;
  /** Only where a post has a title of its own. */
  title?: Fact<number>;
  /** Characters the feed shows before "more". Null when it shows all of them. */
  fold: Fact<number> | null;
  hashtags: Fact<number> | null;
  /** Links one post may hold. */
  links?: Fact<number>;
  /** What pasted text turns into something to click. */
  marks: readonly MarkKind[];
  /** Text over the limit can go out as several posts. */
  threads: boolean;
  media: {
    needs: "any" | "video" | null;
    max: Fact<number>;
    /** Pictures and video can go in one post. */
    mixes: boolean;
    /** Shapes it accepts. Null when it states none. */
    image: Fact<Ratios> | null;
    video: Fact<Ratios> | null;
    /** The shape it asks for, while accepting others. */
    bestVideo?: Fact<Ratios>;
  };
  /** `fills` is the query parameter that prefills the text. */
  compose: { url: string; fills?: string };
}

const official = <T>(value: T, source: string, note?: string): Fact<T> => ({ value, source, confirmed: true, note });
const reported = <T>(value: T, source: string, note?: string): Fact<T> => ({ value, source, confirmed: false, note });

const TIKTOK_API = "https://developers.tiktok.com/doc/content-posting-api-reference-photo-post";
const IG_API = "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media";
const THREADS_API = "https://developers.facebook.com/documentation/threads/posts";
const UPRIGHT: Ratios = { min: 9 / 16, max: 9 / 16 };

export const PLATFORMS: Record<PlatformId, Platform> = {
  x: {
    name: "X",
    icon: "platform-x",
    text: official(280, "https://docs.x.com/resources/fundamentals/counting-characters", "Premium accounts can post up to 25,000."),
    fold: null,
    hashtags: null,
    marks: ["link", "mention", "hashtag"],
    threads: true,
    media: {
      needs: null,
      max: official(4, "https://help.x.com/en/using-x/posting-gifs-and-pictures", "A rise to 20 was reported in November 2026. The help page still says 4."),
      mixes: true,
      image: null,
      video: null,
    },
    compose: { url: "https://x.com/intent/tweet", fills: "text" },
  },
  linkedin: {
    name: "LinkedIn",
    icon: "platform-linkedin",
    text: official(3000, "https://www.linkedin.com/help/linkedin/answer/a528176"),
    fold: reported(210, "https://authoredup.com/blog/linkedin-character-limit", "Reports range from 140 on a phone to 250 on a desktop."),
    hashtags: null,
    marks: ["link", "hashtag"],
    threads: false,
    media: {
      needs: null,
      max: official(20, "https://www.linkedin.com/help/linkedin/answer/a527229"),
      mixes: false,
      image: official({ min: 4 / 5, max: 3 }, "https://www.linkedin.com/help/linkedin/answer/a527229"),
      video: official({ min: 1 / 2.4, max: 2.4 }, "https://www.linkedin.com/help/linkedin/answer/a1311816"),
    },
    // Opens the composer for a signed-in reader. LinkedIn documents no way
    // to fill it in.
    compose: { url: "https://www.linkedin.com/feed/?shareActive=true" },
  },
  instagram: {
    name: "Instagram",
    icon: "platform-instagram",
    text: official(2200, IG_API),
    fold: reported(125, "https://www.blotato.com/tools/post-preview"),
    hashtags: reported(5, "https://www.socialmediatoday.com/news/instagram-implements-new-limits-on-hashtag-use/808309/", "Cut from 30 in December 2025, rolled out gradually. The API page still says 30."),
    marks: ["mention", "hashtag"],
    threads: false,
    media: {
      needs: "any",
      max: official(20, IG_API),
      mixes: true,
      image: official({ min: 4 / 5, max: 1.91 }, IG_API),
      video: null,
      bestVideo: official(UPRIGHT, IG_API),
    },
    compose: { url: "https://www.instagram.com/" },
  },
  threads: {
    name: "Threads",
    icon: "platform-threads",
    text: official(500, THREADS_API, "An emoji counts as its UTF-8 bytes."),
    fold: null,
    hashtags: official(1, THREADS_API, "Only the first tag becomes the topic."),
    links: official(5, THREADS_API),
    marks: ["link", "mention", "hashtag"],
    threads: true,
    media: {
      needs: null,
      max: official(20, THREADS_API),
      mixes: true,
      image: official({ min: 0, max: 10 }, THREADS_API),
      video: null,
      bestVideo: official(UPRIGHT, THREADS_API),
    },
    compose: { url: "https://www.threads.com/intent/post", fills: "text" },
  },
  bluesky: {
    name: "Bluesky",
    icon: "platform-bluesky",
    text: official(300, "https://www.docs.bsky.app/docs/advanced-guides/intent-links", "Characters as a reader sees them, with links shortened. Also at most 3,000 bytes."),
    fold: null,
    hashtags: null,
    marks: ["link", "mention", "hashtag"],
    threads: true,
    media: {
      needs: null,
      max: official(10, "https://unpkg.com/@atproto/api@0.34.3/dist/client/lexicons.js", "Four in the older image embed."),
      mixes: false,
      image: null,
      video: null,
    },
    compose: { url: "https://bsky.app/intent/compose", fills: "text" },
  },
  tiktok: {
    name: "TikTok",
    icon: "platform-tiktok",
    text: official(2200, "https://developers.tiktok.com/doc/content-posting-api-reference-direct-post", "For a video. Photo posts take 4,000."),
    fold: reported(150, "https://bundle.social/tools/tiktok-character-counter", "Reports range from 100 to 150."),
    hashtags: reported(5, "https://www.mediapost.com/publications/article/408371"),
    marks: ["mention", "hashtag"],
    threads: false,
    media: {
      needs: "any",
      max: official(35, TIKTOK_API),
      mixes: false,
      image: null,
      video: null,
      bestVideo: reported(UPRIGHT, "https://developers.tiktok.com/doc/content-posting-api-media-requirements"),
    },
    compose: { url: "https://www.tiktok.com/tiktokstudio/upload" },
  },
  youtube: {
    name: "YouTube",
    icon: "platform-youtube",
    text: official(5000, "https://support.google.com/youtube/answer/57407"),
    title: official(100, "https://support.google.com/youtube/answer/57407"),
    fold: reported(100, "https://www.hootsuite.com/social-media-tools/social-media-caption-preview"),
    hashtags: official(60, "https://support.google.com/youtube/answer/6390658", "Past 60 YouTube ignores all of them."),
    marks: ["link", "mention", "hashtag"],
    threads: false,
    media: {
      needs: "video",
      max: official(1, "https://support.google.com/youtube/answer/57407"),
      mixes: false,
      image: null,
      // Square or upright and at most 3 minutes long is posted as a Short:
      // https://support.google.com/youtube/answer/15424877
      video: null,
    },
    compose: { url: "https://www.youtube.com/upload" },
  },
  facebook: {
    name: "Facebook",
    icon: "platform-facebook",
    text: reported(63206, "https://techcrunch.com/2011/11/30/status-update-character-limit", "Announced in 2011. Facebook's current pages give no figure."),
    fold: reported(477, "https://www.blotato.com/tools/post-preview", "On a desktop. Phones cut earlier."),
    hashtags: null,
    marks: ["link", "hashtag"],
    threads: false,
    media: {
      needs: null,
      max: reported(10, "https://www.ayrshare.com/docs/media-guidelines/facebook-pages"),
      mixes: true,
      image: null,
      video: null,
    },
    compose: { url: "https://www.facebook.com/" },
  },
};

export function isPlatformId(id: string): id is PlatformId {
  return (PLATFORM_IDS as readonly string[]).includes(id);
}

/* ---------- Links, mentions, hashtags ---------- */

export interface Mark { start: number; end: number; kind: MarkKind }

/* A bare domain is a link when its ending is a common one, or a country
   code with a path or a second-level domain in front. Any other two-letter
   ending is more often a file name ("notes.md", "main.rs"). */
const COMMON_TLD = "com|org|net|edu|gov|info|biz|io|ai|app|dev|co|me|tv|xyz|blog|shop|store|tech|site|online|page|link|studio|design|news|live|social";
const LABEL = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
const LINK = new RegExp(
  `https?://[^\\s<>"]+`
  + `|(?<![\\w@./-])(?:(?:${LABEL}\\.)+(?:${COMMON_TLD})|(?:${LABEL}\\.)+(?:co|com|org|ac|go|or)\\.[a-z]{2}|(?:${LABEL}\\.)+[a-z]{2}(?=/))(?![\\w-]|\\.\\w)(?:[/?#][^\\s<>"]*)?`,
  "gi",
);
const TAG = /(?<![\p{L}\p{N}_&/#])#(?=[\p{N}_]*\p{L})[\p{L}\p{M}\p{N}_]+/gu;
const MENTION = /(?<![\p{L}\p{N}_@/.])@[\w](?:[\w.-]*\w)?/gu;

/** Drop punctuation that ends the sentence, not the link. */
function trimLink(url: string): string {
  let end = url.length;
  for (; end > 0; end--) {
    const c = url[end - 1];
    if (".,;:!?'\"”’".includes(c)) continue;
    if (c === ")" && !url.slice(0, end).includes("(")) continue;
    break;
  }
  return url.slice(0, end);
}

/** The links of the texts asked for last. Every platform counts the same few
    texts, and to find the links in a long one takes milliseconds. */
const linked = new Map<string, Mark[]>();
const TEXTS = 100;

function findLinks(text: string): Mark[] {
  let found = linked.get(text);
  if (!found) {
    if (linked.size >= TEXTS) linked.clear();
    linked.set(text, found = Array.from(text.matchAll(LINK), (m) => ({
      start: m.index, end: m.index + trimLink(m[0]).length, kind: "link" as const,
    })));
  }
  return found;
}

/** Every link, mention and hashtag in `text`, in order. */
export function findAllMarks(text: string): Mark[] {
  const links = findLinks(text);
  const free = (at: number) => !links.some((l) => at >= l.start && at < l.end);
  const rest = ([[TAG, "hashtag"], [MENTION, "mention"]] as const).flatMap(([re, kind]) =>
    Array.from(text.matchAll(re), (m) => ({ start: m.index, end: m.index + m[0].length, kind }))
      .filter((m) => free(m.start)));
  return [...links, ...rest].sort((a, b) => a.start - b.start);
}

/** The ones `platform` makes clickable. */
export function findMarks(platform: PlatformId, text: string): Mark[] {
  return findAllMarks(text).filter((m) => PLATFORMS[platform].marks.includes(m.kind));
}

/* ---------- Counting ---------- */

/** A piece of text that must stay whole, and what it counts for. */
interface Unit { start: number; end: number; weight: number }

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const ASCII = /^[\x20-\x7e\n]*$/;

function* graphemes(text: string): Generator<string> {
  if (ASCII.test(text)) yield* text;
  else for (const s of segmenter.segment(text)) yield s.segment;
}

const EMOJI = /\p{Emoji_Presentation}|\p{Regional_Indicator}|\ufe0f|\u20e3/u;

/* twitter-text config v3: these ranges weigh 1, everything else 2.
   https://github.com/twitter/twitter-text/blob/master/config/v3.json */
const X_LIGHT = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const X_LINK = 23;

const isAscii = (g: string) => g.length === 1 && g < "\x7f";

function weighX(grapheme: string): number {
  if (isAscii(grapheme)) return 1;
  if (EMOJI.test(grapheme)) return 2;
  let sum = 0;
  for (const c of grapheme.normalize("NFC")) {
    const code = c.codePointAt(0)!;
    sum += X_LIGHT.some(([from, to]) => code >= from && code <= to) ? 1 : 2;
  }
  return sum;
}

const utf8 = new TextEncoder();
const weighThreads = (g: string) => (isAscii(g) ? 1 : EMOJI.test(g) ? utf8.encode(g).length : [...g].length);

/** What the Bluesky app writes in place of a link before it counts.
    https://github.com/bluesky-social/social-app/blob/main/src/lib/strings/url-helpers.ts */
function shortBlueskyLink(url: string): string {
  try {
    const u = new URL(/^https?:/i.test(url) ? url : `https://${url}`);
    const path = (u.pathname === "/" ? "" : u.pathname) + u.search + u.hash;
    return u.host + (path.length > 15 ? `${path.slice(0, 13)}...` : path);
  } catch {
    return url;
  }
}

const length = (s: string) => s.length;
const sum = (text: string, weigh: (g: string) => number) => {
  let total = 0;
  for (const g of graphemes(text)) total += weigh(g);
  return total;
};

const COUNTING: Partial<Record<PlatformId, { grapheme: (g: string) => number; link: (url: string) => number }>> = {
  x: { grapheme: weighX, link: () => X_LINK },
  threads: { grapheme: weighThreads, link: (url) => sum(url, weighThreads) },
  bluesky: { grapheme: () => 1, link: (url) => sum(shortBlueskyLink(url), () => 1) },
};
const PLAIN = { grapheme: length, link: length };

function units(platform: PlatformId, text: string, offset = 0): Unit[] {
  const { grapheme, link } = COUNTING[platform] ?? PLAIN;
  const out: Unit[] = [];
  let at = 0;
  const plain = (to: number) => {
    for (const g of graphemes(text.slice(at, to))) {
      out.push({ start: offset + at, end: offset + at + g.length, weight: grapheme(g) });
      at += g.length;
    }
  };
  for (const { start, end } of findLinks(text)) {
    plain(start);
    out.push({ start: offset + start, end: offset + end, weight: link(text.slice(start, end)) });
    at = end;
  }
  plain(text.length);
  return out;
}

const weightOf = (list: Unit[]) => list.reduce((n, u) => n + u.weight, 0);

/* ---------- Posts ---------- */

export interface Measure {
  /** What the text counts for. In a thread, its longest part. */
  count: number;
  limit: number;
  over: boolean;
  /** The characters past the limit, as ranges of the text given. */
  overflow: Array<[number, number]>;
  /** What to paste, one entry for each post. */
  posts: string[];
}

interface Part { start: number; text: string }

/** `text` between the author's `---` lines, without the space around them. */
function parts(text: string): Part[] {
  const out: Part[] = [];
  const add = (from: number, to: number) => {
    const piece = text.slice(from, to);
    const inner = piece.trim();
    if (inner) out.push({ start: from + piece.indexOf(inner), text: inner });
  };
  let from = 0;
  for (const m of text.matchAll(/^[ \t]*---[ \t]*$/gm)) {
    add(from, m.index);
    from = m.index + m[0].length;
  }
  // A text with no break in it is one part, exactly as it was written.
  if (from === 0) return text ? [{ start: 0, text }] : [];
  add(from, text.length);
  return out;
}

/** Room that " (3/12)" takes when the total has `digits` digits. */
const numberRoom = (digits: number) => 4 + 2 * digits;

/** Counting a long text takes milliseconds, and one key press asks for the
    same counts in several places. */
const measured = new Map<string, Measure>();
const KEEP = 1000;

export function measure(platform: PlatformId, text: string): Measure {
  const key = `${platform}:${text}`;
  let found = measured.get(key);
  if (!found) {
    if (measured.size >= KEEP) measured.clear();
    measured.set(key, found = measureAnew(platform, text));
  }
  return found;
}

function measureAnew(platform: PlatformId, text: string): Measure {
  const { text: { value: limit }, threads } = PLATFORMS[platform];
  const pieces = parts(text).map((p) => ({ ...p, units: units(platform, p.text, p.start) }));

  if (threads) {
    const room = limit - (pieces.length > 1 ? numberRoom(String(pieces.length).length) : 0);
    const longest = Math.max(0, ...pieces.map((p) => weightOf(p.units)));
    return {
      count: longest + limit - room,
      limit,
      over: longest > room,
      overflow: pieces.flatMap((p) => pastLimit(p.units, room)),
      posts: splitThread(platform, pieces.map((p) => p.text), limit),
    };
  }

  // The break is a blank line here, which weighs the same as its two "\n".
  const all = pieces.flatMap((p, i) => [...(i ? [{ start: p.start, end: p.start, weight: 2 }] : []), ...p.units]);
  const count = weightOf(all);
  return {
    count,
    limit,
    over: count > limit,
    overflow: pieces.length > 1
      ? clip(pastLimit(all, limit), pieces)
      : pastLimit(all, limit),
    posts: [pieces.map((p) => p.text).join("\n\n")],
  };
}

function pastLimit(list: Unit[], limit: number): Array<[number, number]> {
  let used = 0;
  for (const u of list) {
    used += u.weight;
    if (used > limit) return [[u.start, list[list.length - 1].end]];
  }
  return [];
}

/** Keep `ranges` off the `---` lines between `pieces`. */
function clip(ranges: Array<[number, number]>, pieces: Part[]): Array<[number, number]> {
  return ranges.flatMap(([from, to]) => pieces
    .map((p): [number, number] => [Math.max(from, p.start), Math.min(to, p.start + p.text.length)])
    .filter(([a, b]) => a < b));
}

function splitThread(platform: PlatformId, texts: string[], limit: number): string[] {
  if (texts.length === 0) return [""];
  const lists = texts.map((t) => units(platform, t));
  if (texts.length === 1 && weightOf(lists[0]) <= limit) return texts;
  for (let digits = 1; ; digits++) {
    const posts = texts.flatMap((t, i) => splitText(t, lists[i], limit - numberRoom(digits)));
    if (String(posts.length).length <= digits) return posts.map((p, i) => `${p} (${i + 1}/${posts.length})`);
  }
}

function splitText(text: string, list: Unit[], room: number): string[] {
  const isSpace = (u: Unit) => !text.slice(u.start, u.end).trim();
  const out: string[] = [];
  let i = 0;
  while (i < list.length) {
    if (isSpace(list[i])) { i++; continue; }
    const from = list[i].start;
    let used = 0;
    let j = i;
    while (j < list.length && used + list[j].weight <= room) used += list[j++].weight;
    // A link longer than a whole post goes out on its own, over the limit.
    const to = j === list.length ? text.length : j === i ? list[i].end : breakAt(text, from, list[j].start);
    out.push(text.slice(from, to).trimEnd());
    while (i < list.length && list[i].start < to) i++;
  }
  return out;
}

const SENTENCE_END = /[.!?…]+["'”’)\]]*(?=\s)|\n/g;

/** The best place to end a post that starts at `from` and may run to `max`:
    after a sentence, unless that leaves the post mostly empty, else between
    words, else right at `max`. */
function breakAt(text: string, from: number, max: number): number {
  let sentence = -1;
  for (const m of text.slice(from, max + 1).matchAll(SENTENCE_END)) {
    if (m.index + m[0].length <= max - from) sentence = m.index + m[0].length;
  }
  if (sentence > (max - from) / 3) return from + sentence;
  for (let at = max; at > from; at--) if (/\s/.test(text[at])) return at;
  return max;
}

/** Where the feed stops and shows "more", or null when it shows all of `text`. */
export function foldAt(platform: PlatformId, text: string): number | null {
  const fold = PLATFORMS[platform].fold?.value;
  if (!fold || text.length <= fold) return null;
  const at = text.slice(0, fold + 1).search(/\s\S*$/);
  if (at > fold / 2) return at;
  const cut = units(platform, text).find((u) => u.end > fold);
  return cut && cut.start > 0 ? cut.start : fold;
}

/* ---------- Compose page ---------- */

/** The host refuses to open a longer address. */
const MAX_URL = 4096;

/** Where to write the post, with `text` filled in if the platform takes it. */
export function composeUrl(platform: PlatformId, text: string): string {
  const { url, fills } = PLATFORMS[platform].compose;
  if (!fills) return url;
  const filled = `${url}?${fills}=${encodeURIComponent(text)}`;
  return filled.length > MAX_URL ? url : filled;
}
