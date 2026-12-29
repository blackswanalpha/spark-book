/* ============================================================
   sparkBook · src/editor/SocialComposer/index.tsx

   Writes one post for several platforms, over a `*.post.md` file. It
   ends at the clipboard: posting is done on the platform's own page.
   ============================================================ */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { keep, recall, useKept } from "@editor/shared/kept";
import { Button } from "@ui/Button";
import { useWidthSteps } from "@ui/useWidthSteps";
import { arrive, chosenMark, motion } from "@motion/index";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { isTauri, openFileDialog, openUrl } from "@bridge/commands";
import { writeClipboardText } from "@bridge/clipboard";
import { openPath } from "@shell/openDocument";
import { useUndoKeys, type UndoWay } from "@editor/SvgEditor/undoKeys";
import { composeUrl, measure, PLATFORM_IDS, PLATFORMS, type PlatformId } from "@/content/platforms";
import { parsePost, textFor, type Post, type PostStatus } from "@/content/post";
import { notesFor, type MediaFacts, type Note } from "./checks";
import { DateField } from "./DateField";
import { usePostDraft } from "./draft";
import { isAbsolute, mediaKind, MEDIA_EXTENSIONS, pathInPost, pathOnDisk } from "./media";
import { MediaRow, type Size } from "./MediaRow";
import { Preview, type CopyState } from "./Preview";
import type { Layer } from "./runs";
import { STATUS_ICON, STATUS_LABEL, statusEntries } from "./statuses";
import { changeEnd, LineInput, TextBox } from "./TextBox";
import { toast } from "./toast";
import { nowIs } from "./when";
import "./SocialComposer.css";

type Tab = "all" | PlatformId;

const SHOW_KEY = "spark.social.previews";
/** Widths where the layout changes, see SocialComposer.css. */
const WIDTHS = [860, 1240, 1241];

export function SocialComposer({ docId }: { docId: string }) {
  const open = useDocs((s) => Boolean(s.docs[docId]));
  return open ? <Composer key={docId} docId={docId} /> : null;
}

/** What to mark in the text of `tab`: past the limit of a platform that will
    refuse it, and past the first post of one that will make a thread. */
function marksFor(tab: Tab, post: Post): (text: string) => Layer[] {
  const readers = tab === "all" ? post.platforms.filter((p) => post.own[p] === undefined) : [tab];
  return (text) => readers
    .map((p) => ({ tone: PLATFORMS[p].threads ? "split" : "over", ranges: measure(p, text).overflow }))
    .sort((a, b) => b.tone.localeCompare(a.tone))
    .flatMap(({ tone, ranges }) => ranges.map(([from, to]) => ({ from, to, tone })));
}

function dateNote(post: Post): Note | null {
  if (post.status !== "scheduled") return null;
  if (!post.date) return { id: "no-date", tone: "warning", text: "Scheduled, with no date set." };
  if (post.date < nowIs().slice(0, post.date.length)) {
    return { id: "past", tone: "warning", text: "This date has passed and the post is not marked as posted." };
  }
  return null;
}

const textIn = (tab: Tab, post: Post) => (tab === "all" ? post.shared : textFor(post, tab));

const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

function Composer({ docId }: { docId: string }) {
  const path = useDocs((s) => s.docs[docId]?.path ?? null);
  const { post, type, commit, flush } = usePostDraft(docId);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useWidthSteps(root, WIDTHS);
  const box = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLInputElement>(null);

  const [picked, setPicked] = useKept<Tab>(docId, "platform", "all");
  const [looked, setLooked] = useState<PlatformId | null>(null);
  const [showAll, setShowAll] = useState(() => localStorage.getItem(SHOW_KEY) === "all");
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [copied, setCopied] = useState<(CopyState & { platform: PlatformId; text: string }) | null>(null);
  const [copiedTitle, setCopiedTitle] = useState<string | null>(null);
  const [said, setSaid] = useState("");

  const chosen = post.platforms;
  const tab = picked !== "all" && chosen.includes(picked) ? picked : "all";
  const inView = tab !== "all" ? tab : looked && chosen.includes(looked) ? looked : chosen[0] ?? null;

  // A post opens ready to go on writing: at the end, or where the caret was.
  useLayoutEffect(() => {
    const text = box.current;
    if (!text) return;
    const [from, to] = recall<[number, number]>(docId, "caret") ?? [text.value.length, text.value.length];
    text.setSelectionRange(from, to);
    if (!text.value && document.activeElement === document.body) text.focus({ preventScroll: true });
    return () => keep(docId, "caret", [text.selectionStart, text.selectionEnd]);
  }, [docId]);

  const media = useMemo<MediaFacts[]>(() => post.media.flatMap((p) => {
    const kind = mediaKind(p);
    return kind ? [{ path: p, kind, ...sizes[p] }] : [];
  }), [post.media, sizes]);

  const onSize = useCallback((p: string, size: Size) => {
    setSizes((s) => (s[p]?.width === size.width && s[p]?.height === size.height ? s : { ...s, [p]: size }));
  }, []);

  /* ---------- Copy and open ---------- */

  const copyState = (platform: PlatformId): CopyState | null =>
    copied?.platform === platform && copied.text === textFor(post, platform) ? copied : null;

  /** Copy one post of a thread, or the next in turn. Gives back what was copied. */
  const copy = async (platform: PlatformId, index?: number): Promise<string | null> => {
    flush();
    const text = textFor(post, platform);
    const { posts } = measure(platform, text);
    const was = copyState(platform);
    const at = index ?? was?.next ?? 0;
    if (!posts[at]) return null;
    if (!(await writeClipboardText(posts[at]))) {
      toast("error", "The text could not be copied", "The clipboard did not take it. Select the text and copy it by hand.");
      return null;
    }
    const { name } = PLATFORMS[platform];
    // After the last one it starts over.
    const parts = was && (index !== undefined || was.next !== null) ? [...was.parts, at] : [at];
    const left = posts.map((_, i) => i).filter((i) => !parts.includes(i));
    setCopied({ platform, text, parts, next: left.find((i) => i > at) ?? left[0] ?? null });
    setSaid(posts.length > 1 ? `Copied post ${at + 1} of ${posts.length} for ${name}.` : `Copied the text for ${name}.`);
    return posts[at];
  };

  const openPage = async (platform: PlatformId) => {
    const { posts } = measure(platform, textFor(post, platform));
    const text = posts[0] ? await copy(platform, 0) : null;
    try {
      await openUrl(composeUrl(platform, posts[0]));
    } catch {
      toast("error", `${PLATFORMS[platform].name} could not be opened`, text ? "The text is on the clipboard, ready to paste." : undefined);
    }
  };

  const copyTitle = async () => {
    if (await writeClipboardText(post.title)) {
      setCopiedTitle(post.title);
      setSaid("Copied the title.");
    } else toast("error", "The title could not be copied");
  };

  const latest = useRef({ copy, inView });
  latest.current = { copy, inView };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (e.target !== document.body && !root.current?.contains(e.target as Node)) return;
      if (!latest.current.inView) return;
      e.preventDefault();
      void latest.current.copy(latest.current.inView);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------- Media ---------- */

  const addFiles = useCallback((files: string[]) => {
    const usable = files.filter(mediaKind).map((f) => pathInPost(path, f));
    if (usable.length < files.length) toast("info", "Only pictures and videos can go in a post");
    const fresh = usable.filter((f) => !post.media.includes(f));
    if (fresh.length) commit({ media: [...post.media, ...fresh] });
  }, [path, post.media, commit]);

  const pickFiles = async () => {
    const files = await openFileDialog({ multiple: true, filters: [{ name: "Pictures and video", extensions: MEDIA_EXTENSIONS }] });
    if (files) addFiles([files].flat());
  };

  const { dropping, dropProps } = useFileDrop(root, addFiles);

  /* ---------- Undo ---------- */

  const choose = (next: Tab) => {
    flush();
    setPicked(next);
    if (next !== "all") setLooked(next);
  };

  /** The field that an undo was asked from, and its caret afterwards. */
  const land = useRef<{ field: React.RefObject<HTMLInputElement | HTMLTextAreaElement>; at: number } | null>(null);
  const go = (way: UndoWay) => {
    flush();
    const read = () => parsePost(useDocs.getState().docs[docId]?.raw ?? "");
    const was = read();
    useDocs.getState()[way](docId);
    const now = read();
    const changed = (t: Tab) => textIn(t, was) !== textIn(t, now);
    // A change to a text that is not in view would go unseen.
    const to = changed(tab) ? tab : (["all", ...now.platforms] as Tab[]).find(changed) ?? tab;
    if (to !== tab) choose(to);
    if (document.activeElement === box.current && changed(to)) land.current = { field: box, at: changeEnd(textIn(to, was), textIn(to, now)) };
    if (document.activeElement === title.current && was.title !== now.title) land.current = { field: title, at: changeEnd(was.title, now.title) };
  };
  useUndoKeys(root, docId, go);

  useLayoutEffect(() => {
    if (!land.current) return;
    const { field, at } = land.current;
    land.current = null;
    field.current?.setSelectionRange(at, at);
  }, [post, tab]);

  const latestGo = useRef(go);
  latestGo.current = go;
  useEffect(() => {
    const take = (way: UndoWay) => (e: Event) => {
      if ((e as CustomEvent<{ docId?: string }>).detail?.docId !== docId) return;
      e.preventDefault();
      latestGo.current(way);
    };
    const [onUndo, onRedo] = [take("undo"), take("redo")];
    window.addEventListener("spark:surface:undo", onUndo);
    window.addEventListener("spark:surface:redo", onRedo);
    return () => {
      window.removeEventListener("spark:surface:undo", onUndo);
      window.removeEventListener("spark:surface:redo", onRedo);
    };
  }, [docId]);

  /* ---------- Render ---------- */

  const toggle = (p: PlatformId) =>
    commit({ platforms: chosen.includes(p) ? chosen.filter((id) => id !== p) : [...chosen, p] });
  const show = (all: boolean) => {
    setShowAll(all);
    localStorage.setItem(SHOW_KEY, all ? "all" : "one");
  };

  const ownText = chosen.filter((p) => post.own[p] !== undefined);
  const notes = [
    ...[dateNote(post)].filter((n) => n !== null).map((note) => ({ platform: null, note })),
    ...(tab === "all" ? chosen : [tab]).flatMap((platform) => notesFor(platform, post, media).map((note) => ({ platform, note }))),
  ].sort((a, b) => TONES.indexOf(a.note.tone) - TONES.indexOf(b.note.tone));

  const preview = (platform: PlatformId) => (
    <Preview
      key={platform}
      platform={platform}
      post={post}
      postPath={path}
      sizes={sizes}
      copied={copyState(platform)}
      titleCopied={copiedTitle === post.title}
      inView={platform === inView}
      onCopy={(i) => { setLooked(platform); void copy(platform, i); }}
      onCopyTitle={() => void copyTitle()}
      onOpen={() => void openPage(platform)}
      onPosted={() => commit({ status: "posted" })}
      onAddMedia={() => void pickFiles()}
    />
  );

  return (
    <div className="soc" ref={root} onBlur={flush} {...dropProps}>
      <div className="soc__panes">
        <div className="soc__write">
          <LineInput ref={title} className="soc__title" label="Title" placeholder="Title" value={post.title}
            onChange={(text) => type({ title: text })} onUndo={go} />

          <div className="soc__controls">
            <DropdownRoot>
              <DropdownTrigger asChild>
                <Button icon={STATUS_ICON[post.status]} iconRight="chevron-down" aria-label={`Status: ${STATUS_LABEL[post.status]}`}>
                  {STATUS_LABEL[post.status]}
                </Button>
              </DropdownTrigger>
              <DropdownContent entries={statusEntries(post.status)} onSelect={(s) => commit({ status: s as PostStatus })} />
            </DropdownRoot>
            <DateField value={post.date} onChange={(date) => commit({ date })} />
            <div className="soc__platforms" role="group" aria-label="Platforms">
              {PLATFORM_IDS.map((p) => (
                <button key={p} type="button" className="soc-chip" aria-pressed={chosen.includes(p)}
                  aria-label={PLATFORMS[p].name} title={PLATFORMS[p].name} onClick={() => toggle(p)}>
                  <Icon name={PLATFORMS[p].icon} size={16} weight={chosen.includes(p) ? "fill" : "regular"} />
                </button>
              ))}
            </div>
          </div>

          <TabStrip tab={tab} post={post} onChoose={choose} />
          <div className="soc__text" role="tabpanel" id="soc-panel" aria-labelledby={`soc-tab-${tab}`}>
            <TextBox
              ref={box}
              id="soc-text"
              label={tab === "all" ? "Text for all platforms" : `Text for ${PLATFORMS[tab].name}`}
              placeholder={tab === "all" ? "Write the post" : `Nothing will be posted on ${PLATFORMS[tab].name}`}
              value={textIn(tab, post)}
              onChange={(text) => type(tab === "all" ? { shared: text } : { own: { [tab]: text } })}
              onUndo={go}
              marks={marksFor(tab, post)}
              describedBy="soc-notes"
            />
          </div>
          {tab === "all"
            ? ownText.length > 0 && <p className="soc__own">{list(ownText.map((p) => PLATFORMS[p].name))} {ownText.length === 1 ? "has its" : "have their"} own text.</p>
            : (
              <p className="soc__own">
                {post.own[tab] === undefined
                  ? `This is the shared text. Edit it here to give ${PLATFORMS[tab].name} its own.`
                  : <>
                      {PLATFORMS[tab].name} has its own text.
                      <Button size="sm" variant="ghost" onClick={() => { commit({ own: { [tab]: undefined } }); box.current?.focus(); }}>Use shared text</Button>
                    </>}
              </p>
            )}

          <MediaRow
            post={path}
            media={post.media}
            onChange={(next) => commit({ media: next })}
            onAdd={() => void pickFiles()}
            onOpen={(p) => {
              const file = pathOnDisk(path, p);
              if (file) openPath(file).catch(() => toast("error", `${p} could not be opened`, "It may have been moved or deleted."));
            }}
            onSize={onSize}
            dropping={dropping}
          />

          <ul className="soc__notes" id="soc-notes" aria-label="Notes">
            {notes.map(({ platform, note }) => (
              <li key={`${platform}:${note.id}`} ref={arrive} data-tone={note.tone}>
                <Icon name={platform ? PLATFORMS[platform].icon : "calendar"} size={14} />
                {note.text}
              </li>
            ))}
          </ul>
        </div>

        <div className="soc__look">
          {inView ? (
            <>
              <div className="soc__lookbar">
                {!showAll && chosen.length > 1 && (
                  <div role="group" aria-label="Preview" className="soc__pick">
                    {chosen.map((p) => (
                      <button key={p} type="button" className="soc-chip" aria-pressed={p === inView}
                        aria-label={`Preview ${PLATFORMS[p].name}`} title={PLATFORMS[p].name}
                        onClick={() => { setLooked(p); if (tab !== "all") choose(p); }}>
                        {p === inView && <motion.i className="soc__chosen" {...chosenMark(id)} />}
                        <Icon name={PLATFORMS[p].icon} size={16} />
                      </button>
                    ))}
                  </div>
                )}
                {chosen.length > 1 && (
                  <Button variant="ghost" aria-pressed={showAll} onClick={() => show(!showAll)}>
                    {showAll ? "Show one at a time" : `Show all ${chosen.length}`}
                  </Button>
                )}
              </div>
              {showAll ? chosen.map(preview) : preview(inView)}
            </>
          ) : (
            <p className="soc__none">Choose a platform to see how the post will look there.</p>
          )}
        </div>
      </div>
      <div className="visually-hidden" role="status">{said}</div>
    </div>
  );
}

const TONES: Note["tone"][] = ["danger", "warning", "info"];

function TabStrip({ tab, post, onChoose }: { tab: Tab; post: Post; onChoose: (tab: Tab) => void }) {
  const tabs: Tab[] = ["all", ...post.platforms];
  const strip = useRef<HTMLDivElement>(null);
  const id = useId();

  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    onChoose(tabs[next]);
    (strip.current?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <div className="soc-tabs" role="tablist" aria-label="Text" ref={strip} onKeyDown={onKeyDown}>
      {tabs.map((t) => {
        const on = t === tab;
        const common = { role: "tab", type: "button", className: "soc-tab", id: `soc-tab-${t}`, "aria-selected": on, "aria-controls": "soc-panel", tabIndex: on ? 0 : -1, onClick: () => onChoose(t) } as const;
        // Only when another tab is chosen: the counts change its width with
        // every letter.
        const mark = on && <motion.i className="soc__chosen" {...chosenMark(id)} layoutDependency={tab} />;
        if (t === "all") return <button key={t} {...common}>{mark}All platforms</button>;
        const { name, icon, threads } = PLATFORMS[t];
        const { count, limit, over, posts } = measure(t, textFor(post, t));
        const own = post.own[t] !== undefined;
        const n = (v: number) => v.toLocaleString("en-US");
        return (
          <button key={t} {...common} title={own ? `${name} has its own text` : name}
            aria-label={`${name}, ${n(count)} of ${n(limit)} characters${posts.length > 1 ? `, thread of ${posts.length}` : over ? ", over the limit" : ""}${own ? ", own text" : ""}`}>
            {mark}
            <Icon name={icon} size={14} />
            <span className="soc-tab__name">{name}</span>
            {own && <Icon name="pencil" size={12} className="soc-tab__own" />}
            <span className="soc-tab__count" data-tone={over ? (threads ? "split" : "over") : undefined}>
              {n(count)}<span className="soc-tab__limit">/{n(limit)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Dropping files ---------- */

const takesText = (target: EventTarget) => target instanceof Element && target.closest("input, textarea") !== null;

/** Files dragged in from the explorer, which carry their path as text, and
    from the desktop, which Tauri reports as an event of the window. */
function useFileDrop(root: React.RefObject<HTMLElement>, onFiles: (paths: string[]) => void) {
  const [dropping, setDropping] = useState(false);
  const take = useRef(onFiles);
  take.current = onFiles;

  useEffect(() => {
    if (!isTauri) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "leave") return setDropping(false);
        const r = root.current?.getBoundingClientRect();
        const x = payload.position.x / window.devicePixelRatio;
        const y = payload.position.y / window.devicePixelRatio;
        const over = Boolean(r && r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
        setDropping(over && payload.type !== "drop");
        if (over && payload.type === "drop" && payload.paths.length) take.current(payload.paths);
      }))
      .then((unlisten) => { if (gone) unlisten(); else stop = unlisten; })
      .catch(() => {});
    return () => { gone = true; stop?.(); };
  }, [root]);

  return {
    dropping,
    dropProps: {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes("text/plain") || takesText(e.target)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      },
      // Before the text field under the pointer gets to insert the path.
      onDropCapture: (e: React.DragEvent) => {
        setDropping(false);
        const file = e.dataTransfer.getData("text/plain");
        if (isAbsolute(file) && !file.includes("\n") && (mediaKind(file) || !takesText(e.target))) {
          e.preventDefault();
          e.stopPropagation();
          take.current([file]);
        } else if (!takesText(e.target)) {
          e.preventDefault();
        }
      },
    },
  };
}
