/* ============================================================
   sparkBook · src/editor/SocialComposer/checks.ts
   What to tell the author about a post on one platform.
   ============================================================ */
import { findAllMarks, measure, PLATFORMS, type Fact, type Mark, type PlatformId, type Ratios } from "@/content/platforms";
import { textFor, titleOver, type Post } from "@/content/post";

export interface MediaFacts {
  /** As the post spells it. */
  path: string;
  kind: "image" | "video";
  /** Unknown until the file has loaded. */
  width?: number;
  height?: number;
}

export interface Note {
  id: string;
  /** danger: the platform will refuse it. warning: it will not look as meant. */
  tone: "danger" | "warning" | "info";
  text: string;
}

const number = (n: number) => n.toLocaleString("en-US");
const many = (n: number, one: string) => `${number(n)} ${one}${n === 1 ? "" : "s"}`;
const takes = (fact: Fact<unknown>) => (fact.confirmed ? "takes" : "is reported to take");
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const NAMED: Array<[number, number]> = [[1, 1], [4, 5], [5, 4], [3, 4], [4, 3], [2, 3], [3, 2], [9, 16], [16, 9], [3, 1], [1, 3], [2, 1], [1, 2], [10, 1]];

/** A width-to-height ratio the way people say it. */
export function ratioLabel(ratio: number): string {
  const named = NAMED.find(([w, h]) => Math.abs(ratio / (w / h) - 1) < 0.01);
  if (named) return named.join(":");
  const round = (n: number) => String(Math.round(n * 100) / 100);
  return ratio >= 1 ? `${round(ratio)}:1` : `1:${round(1 / ratio)}`;
}

/** Room for encoders that round a side to a multiple of 8 or 16. */
const SLACK = 1.01;
const fits = (ratio: number, { min, max }: Ratios) => ratio * SLACK >= min && ratio <= max * SLACK;

/** The platforms mostly share one text, and to find its links and hashtags
    takes milliseconds when it is long. Kept for the next one that asks. */
let found: { text: string; marks: Mark[] } = { text: "", marks: [] };
function marksOf(text: string): Mark[] {
  if (found.text !== text) found = { text, marks: findAllMarks(text) };
  return found.marks;
}

export function notesFor(platform: PlatformId, post: Post, media: MediaFacts[]): Note[] {
  const { name, text: limit, title, fold, hashtags, links, marks, threads, media: rules } = PLATFORMS[platform];
  const text = textFor(post, platform);
  const { count, over, posts } = measure(platform, text);
  const all = marksOf(text);
  const total = (kind: string) => all.filter((m) => m.kind === kind).length;
  const notes: Note[] = [];
  const say = (id: string, tone: Note["tone"], line: string) => notes.push({ id, tone, text: line });

  if (over && !threads) say("over", "danger", `${many(count - limit.value, "character")} over ${name}'s limit of ${number(limit.value)}.`);
  if (posts.length > 1) say("thread", "info", `Goes out on ${name} as a thread of ${posts.length} posts.`);

  if (title && !post.title) say("no-title", "danger", `${name} needs a title.`);
  if (title && titleOver(post, platform)) {
    say("title", "danger", `The title is ${many(post.title.length - title.value, "character")} over ${name}'s limit of ${title.value}.`);
  }

  if (hashtags && total("hashtag") > hashtags.value) {
    const why = hashtags.confirmed && hashtags.note ? ` ${hashtags.note}` : "";
    say("hashtags", "warning", `${many(total("hashtag"), "hashtag")}. ${name} ${takes(hashtags)} ${hashtags.value}.${why}`);
  }
  if (links && total("link") > links.value) {
    say("links", "danger", `${many(total("link"), "link")}. ${name} ${takes(links)} ${links.value}.`);
  }
  if (total("link") && !marks.includes("link")) {
    say("dead-link", "warning", `A link in ${/^[AEIOU]/.test(name) ? "an" : "a"} ${name} caption cannot be clicked.`);
  }

  const firstLine = text.split("\n", 1)[0].length;
  if (fold && firstLine > fold.value) {
    say("first-line", "warning", `The first line is ${number(firstLine)} characters. The feed shows about ${fold.value} before “more”.`);
  }

  const videos = media.filter((m) => m.kind === "video");
  if (rules.needs === "video" && !videos.length) say("needs", "danger", `${name} needs a video.`);
  else if (rules.needs && !media.length) say("needs", "danger", `${name} needs a picture or a video.`);
  else if (!rules.mixes && videos.length && videos.length < media.length) {
    say("mix", "danger", rules.needs === "video" ? `${name} takes a video and no pictures.` : `${name} takes pictures or a video in one post, not both.`);
  } else if (media.length > rules.max.value) {
    say("files", "danger", `${many(media.length, "file")}. ${name} ${takes(rules.max)} ${rules.max.value}.`);
  }

  for (const m of media) {
    if (!m.width || !m.height) continue;
    const ratio = m.width / m.height;
    const is = `${fileName(m.path)} is ${ratioLabel(ratio)}.`;
    const range = rules[m.kind];
    if (range && !fits(ratio, range.value)) {
      const span = range.value.min ? `${ratioLabel(range.value.min)} to ${ratioLabel(range.value.max)}` : `up to ${ratioLabel(range.value.max)}`;
      say(`shape:${m.path}`, "warning", `${is} ${name} ${takes(range)} ${span}${m.kind === "image" ? " and crops the rest" : ""}.`);
    } else if (m.kind === "video" && rules.bestVideo && !fits(ratio, rules.bestVideo.value)) {
      say(`shape:${m.path}`, "warning", `${is} ${name} ${rules.bestVideo.confirmed ? "recommends" : "is made for"} ${ratioLabel(rules.bestVideo.value.min)}${rules.bestVideo.confirmed ? " for video" : " video"}.`);
    } else if (m.kind === "video" && platform === "youtube" && ratio <= SLACK) {
      say(`shape:${m.path}`, "info", `${is} YouTube posts it as a Short if it runs 3 minutes or less.`);
    }
  }
  return notes;
}
