/* ============================================================
   sparkBook · src/editor/PostsBoard/Card.tsx
   One post, on the board or on a day.
   ============================================================ */
import { useMemo, useRef, useState } from "react";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { Popover, PopoverAnchor, PopoverContent } from "@ui/Popover";
import { useFocusReturn } from "@ui/useFocusReturn";
import { PLATFORMS } from "@/content/platforms";
import { overLimit, POST_STATUSES, threadsOf, type Post, type PostStatus } from "@/content/post";
import { DatePicker } from "../SocialComposer/DateField";
import { STATUS_ICON, STATUS_LABEL, statusEntries } from "../SocialComposer/statuses";
import { timeLabel, timeOf, whenLabel } from "../SocialComposer/when";

interface Props {
  path: string;
  post: Post;
  /** On a day the card shows its status and time, on the board its date. */
  on: "board" | "day";
  lifted: boolean;
  onOpen: () => void;
  onStatus: (status: PostStatus) => void;
  onDate: (date: string | null) => void;
  /** Alt and an arrow key. */
  onStep: (key: string) => boolean;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
}

const names = (ids: Post["platforms"]) => ids.map((p) => PLATFORMS[p].name).join(", ");

export const titleOf = (path: string, post?: Post) =>
  post?.title || (path.split(/[\\/]/).pop() ?? path).replace(/\.post\.md$/i, "");

export function Card({ path, post, on, lifted, onOpen, onStatus, onDate, onStep, onPointerDown }: Props) {
  const [menu, setMenu] = useState(false);
  const [dating, setDating] = useState(false);
  const wantsDate = useRef(false);
  const returnFocus = useFocusReturn(dating);

  const title = titleOf(path, post);
  const [over, threads] = useMemo(() => [overLimit(post), threadsOf(post)], [post]);
  const when = post.date === null ? null
    : on === "board" ? whenLabel(post.date)
      : timeOf(post.date) && timeLabel(timeOf(post.date));

  const entries: DropdownEntry[] = [
    { id: "open", label: "Open", icon: "external" },
    { id: "line-1", separator: true },
    ...statusEntries(post.status),
    { id: "line-2", separator: true },
    { id: "date", label: post.date ? "Change date" : "Set a date", icon: "calendar" },
    ...(post.date ? [{ id: "undate", label: "Clear date", icon: "close" }] : []),
  ];
  const onSelect = (id: string) => {
    if (id === "open") onOpen();
    else if (id === "date") wantsDate.current = true;
    else if (id === "undate") onDate(null);
    else if ((POST_STATUSES as readonly string[]).includes(id)) onStatus(id as PostStatus);
  };

  // The menu is drawn elsewhere, but React hands its events to the card too.
  const mine = (e: React.SyntheticEvent) => e.currentTarget.contains(e.target as Node);

  return (
    <Popover open={dating} onOpenChange={setDating}>
      <PopoverAnchor asChild>
        <div
          className="pb-card"
          data-on={on}
          data-lifted={lifted || undefined}
          onPointerDown={(e) => { if (mine(e) && !(e.target as Element).closest(".pb-card__more")) onPointerDown(e); }}
          onContextMenu={(e) => { if (mine(e)) { e.preventDefault(); setMenu(true); } }}
          onKeyDown={(e) => { if (mine(e) && e.altKey && e.key.startsWith("Arrow") && onStep(e.key)) e.preventDefault(); }}
        >
          <button type="button" className="pb-card__open" data-path={path} title={title} onClick={onOpen}>
            <span className="pb-card__title" dir="auto">{title}</span>
            <span className="pb-card__meta">
              {on === "day" && (
                <>
                  <Icon name={STATUS_ICON[post.status]} size={12} />
                  <span className="visually-hidden">{STATUS_LABEL[post.status]}</span>
                </>
              )}
              {when && <span className="pb-card__when">{when}</span>}
              {!when && on === "board" && post.status === "scheduled" && <span className="pb-card__missing">No date set</span>}
              {post.platforms.length > 0 && (
                <span className="pb-card__platforms">
                  {post.platforms.map((p) => <Icon key={p} name={PLATFORMS[p].icon} size={12} />)}
                  <span className="visually-hidden">{names(post.platforms)}</span>
                </span>
              )}
            </span>
            {over.length > 0 && (
              <span className="pb-card__over"><Icon name="alert" size={12} />Over the limit on {names(over)}</span>
            )}
            {on === "board" && threads.length > 0 && (
              <span className="pb-card__thread">
                {threads.map((t) => `Thread of ${t.posts} on ${PLATFORMS[t.platform].name}`).join(", ")}
              </span>
            )}
          </button>
          <DropdownRoot open={menu} onOpenChange={setMenu}>
            <DropdownTrigger asChild>
              <button
                type="button"
                className="pb-card__more"
                aria-label={`Move or open ${title}`}
                // The menu gives focus back when it has closed. Only then can
                // the date popover keep it.
                onFocus={() => {
                  if (!wantsDate.current) return;
                  wantsDate.current = false;
                  setDating(true);
                }}
              >
                <Icon name="more" size={16} />
              </button>
            </DropdownTrigger>
            <DropdownContent entries={entries} onSelect={onSelect} align="end" />
          </DropdownRoot>
        </div>
      </PopoverAnchor>
      <PopoverContent
        className="soc-datepop"
        aria-label={`Date of ${title}`}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.soc-cal__day[tabindex="0"]')?.focus();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DatePicker value={post.date} onChange={onDate} onDone={() => setDating(false)} />
      </PopoverContent>
    </Popover>
  );
}
