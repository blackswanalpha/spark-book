/* ============================================================
   sparkBook · src/editor/SocialComposer/Preview.tsx

   The post as one platform shows it: the order of its parts, the shape
   it crops media to, where its feed stops the text, and what becomes
   clickable. Drawn in the app's own type and colours.
   ============================================================ */
import { memo, useRef, useState } from "react";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { Kbd } from "@ui/Kbd";
import { findMarks, foldAt, measure, PLATFORMS, type PlatformId } from "@/content/platforms";
import { textFor, type Post } from "@/content/post";
import { mediaKind, pathOnDisk, useMediaSource } from "./media";
import type { Size } from "./MediaRow";
import { runsOf, type Layer } from "./runs";

/** Which posts of a thread were copied, and the one whose turn it is: null
    when none is left. */
export interface CopyState { parts: number[]; next: number | null }

interface Props {
  platform: PlatformId;
  post: Post;
  postPath: string | null;
  sizes: Record<string, Size>;
  copied: CopyState | null;
  titleCopied: boolean;
  /** The one that Ctrl+Enter copies. */
  inView: boolean;
  onCopy: (index?: number) => void;
  onCopyTitle: () => void;
  onOpen: () => void;
  onPosted: () => void;
  onAddMedia: () => void;
}

export function Preview(props: Props) {
  const { platform, post, copied, inView, onCopy, onOpen, onPosted } = props;
  const { name, icon, compose, threads } = PLATFORMS[platform];
  const { posts, count, limit, over } = measure(platform, textFor(post, platform));
  const copy = useRef<HTMLButtonElement>(null);
  const many = posts.length > 1;
  const done = copied?.next === null;
  const label = done ? "Copied" : many ? `Copy ${(copied?.next ?? 0) + 1} of ${posts.length}` : "Copy";
  const nothing = !posts[0];

  return (
    <section className={`pv pv--${platform}`} aria-label={`${name} preview`}>
      <header className="pv__head">
        <Icon name={icon} size={16} />
        <h3>{name}</h3>
        <span className="pv__count" data-tone={over ? (threads ? "split" : "over") : undefined}>
          {many ? `${posts.length} posts` : `${count.toLocaleString("en-US")} / ${limit.toLocaleString("en-US")}`}
        </span>
        <div className="pv__actions">
          {done && post.status !== "posted" && (
            // This button goes away once pressed, so hand the keyboard on.
            <Button className="pv__posted" variant="ghost" icon="done" onClick={() => { copy.current?.focus(); onPosted(); }}>Mark as posted</Button>
          )}
          <Button variant="ghost" iconRight="external" onClick={onOpen}
            title={compose.fills
              ? `Copies the text and opens ${name} with it filled in`
              : `Copies the text and opens ${name}. Paste it there.`}>
            Open {name}
          </Button>
          <Button ref={copy} variant={inView ? "primary" : "secondary"} icon={done ? "check" : "copy"} data-copied={done || undefined} disabled={nothing}
            title={nothing ? "There is no text to copy yet" : undefined} onClick={() => onCopy()}>
            {label}
          </Button>
          {inView && !nothing && <span className="pv__key"><Kbd>Ctrl Enter</Kbd></span>}
        </div>
      </header>
      <Body {...props} posts={posts} />
    </section>
  );
}

function Body({ platform, post, posts, copied, titleCopied, onCopy, onCopyTitle, ...rest }: Props & { posts: string[] }) {
  const media = <Media platform={platform} media={post.media} {...rest} />;
  const [first, ...more] = posts;
  const text = <Text platform={platform} text={first} />;

  if (platform === "tiktok") {
    return <div className="pv__post">{media}<div className="pv__over">{text}</div></div>;
  }
  if (platform === "instagram") return <div className="pv__post">{media}{text}</div>;
  if (platform === "youtube") {
    return (
      <div className="pv__post">
        {media}
        <div className="pv__title">
          <p dir="auto">{post.title || "No title yet"}</p>
          {post.title && <Button size="sm" variant="icon" icon={titleCopied ? "check" : "copy"} data-copied={titleCopied || undefined}
            aria-label="Copy the title" title="Copy the title" onClick={onCopyTitle} />}
        </div>
        <div className="pv__desc">{text}</div>
      </div>
    );
  }
  if (!more.length) return <div className="pv__post">{text}{media}</div>;
  return (
    <ol className="pv__thread">
      {posts.map((part, i) => {
        const ticked = copied?.parts.includes(i);
        return (
          <li key={i} className="pv__post">
            <div className="pv__part">
              <Text platform={platform} text={part} />
              <Button size="sm" variant="icon" icon={ticked ? "check" : "copy"} data-copied={ticked || undefined}
                aria-label={`Copy post ${i + 1} of ${posts.length}`} title={`Copy post ${i + 1}`} onClick={() => onCopy(i)} />
            </div>
            {i === 0 && media}
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Text ---------- */

/** How the feed ends a text it cuts. */
const MORE: Partial<Record<PlatformId, string>> = { facebook: "See more" };

/** Finding what is clickable takes milliseconds in a long text, so a key in
    another field, or in another part of the thread, does not ask again. */
const Text = memo(function Text({ platform, text }: { platform: PlatformId; text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const { overflow } = measure(platform, text);
  // The overflow lies far past the fold, so a text that is too long is shown whole.
  const fold = overflow.length ? null : foldAt(platform, text);
  const shown = fold !== null && !open ? text.slice(0, fold) : text;
  const layers: Layer[] = [
    ...findMarks(platform, text).map((m) => ({ from: m.start, to: m.end, tone: "mark" })),
    ...overflow.map(([from, to]) => ({ from, to, tone: "over" })),
  ].map((l) => ({ ...l, to: Math.min(l.to, shown.length) })).filter((l) => l.from < l.to);

  return (
    <p className="pv__text" dir="auto">
      {runsOf(shown.length, layers).map((r) => {
        const part = shown.slice(r.from, r.to);
        if (r.tone === "over") return <mark key={r.from} className="is-over">{part}</mark>;
        return r.tone ? <span key={r.from} className="pv__mark">{part}</span> : part;
      })}
      {fold !== null && (
        <>
          {open ? " " : "… "}
          <button type="button" className="pv__more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : MORE[platform] ?? "more"}
          </button>
        </>
      )}
    </p>
  );
});

/* ---------- Media ---------- */

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The shape a platform shows a lone file in. */
function frameRatio(platform: PlatformId, size: Size | undefined): number {
  const own = size ? size.width / size.height : 16 / 9;
  if (platform === "tiktok") return 9 / 16;
  if (platform === "youtube") return own <= 1 ? 9 / 16 : 16 / 9;
  const { min, max } = PLATFORMS[platform].media.image?.value ?? { min: 3 / 4, max: 3 };
  return clamp(own, Math.max(min, 9 / 16), Math.min(max, 3));
}

/** Platforms that show several pictures as a row to swipe. The rest tile them. */
const SWIPES: readonly PlatformId[] = ["instagram", "threads", "tiktok"];
const TILES = 4;

function Media({ platform, media: all, sizes, postPath, onAddMedia }: { platform: PlatformId; media: string[] } & Pick<Props, "sizes" | "postPath" | "onAddMedia">) {
  const { needs } = PLATFORMS[platform].media;
  const media = needs === "video" ? all.filter((m) => mediaKind(m) === "video") : all;
  if (!media.length) {
    if (!needs) return null;
    return (
      <div className="pv__empty" style={{ aspectRatio: platform === "instagram" ? "4 / 5" : platform === "tiktok" ? "9 / 16" : "16 / 9" }}>
        <Button variant="ghost" icon="plus" onClick={onAddMedia}>{needs === "video" ? "Add a video" : "Add a picture or a video"}</Button>
      </div>
    );
  }
  const ratio = frameRatio(platform, sizes[media[0]]);
  const swipes = SWIPES.includes(platform);
  const shown = swipes ? media : media.slice(0, TILES);
  const frame = swipes || shown.length === 1 ? ratio : 16 / 9;
  return (
    <div className="pv__media" data-count={shown.length} data-swipes={(swipes && shown.length > 1) || undefined}
      style={{ "--ratio": frame } as React.CSSProperties}>
      {shown.map((path, i) => (
        <Shot key={`${path}:${i}`} path={path} file={pathOnDisk(postPath, path)}
          rest={!swipes && i === TILES - 1 ? media.length - TILES : 0} />
      ))}
    </div>
  );
}

function Shot({ path, file, rest }: { path: string; file: string | null; rest: number }) {
  const { url, failed, onError } = useMediaSource(file);
  const kind = mediaKind(path);
  return (
    <div className="pv__shot">
      {failed || !kind ? <span className="pv__gone">{path} could not be shown</span>
        : !url ? null
          : kind === "image" ? <img src={url} alt={path.split("/").pop()} draggable={false} onError={onError} />
            : <video src={url} controls muted playsInline preload="metadata" aria-label={path.split("/").pop()} onError={onError} />}
      {rest > 0 && <span className="pv__rest">{rest} more</span>}
    </div>
  );
}
