/* ============================================================
   sparkBook · src/studio/library/Library.tsx
   The sidebar of the Studio: the agents at work, and under them the
   media of the project, newest first.
   ============================================================ */
import { memo, useMemo, useRef, useState } from "react";
import { copyPath, isTauri, mkdir, openFileDialog } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { useProjects } from "@store/projects";
import { Icon } from "@ui/Icon";
import { ThreadList } from "../director/ThreadList";
import { KINDS, kindOf, nameOf, type Kind } from "../kinds";
import { useLibrary, useMedia } from "./media";
import { putOnStage, Tile } from "./Tile";
import "./Library.css";

/** Drawn at once. More come with the button under them. */
const PAGE = 60;
/** From here on a list is worth searching. */
const MANY = 12;

/** Copy files from elsewhere into the project's media folder. */
async function bringIn(root: string, say: (how: string | null) => void) {
  const picked = await openFileDialog({ multiple: true });
  const paths = picked === null ? [] : [picked].flat();
  if (!paths.length) return;
  const folder = `${root.replace(/\/$/, "")}/media`;
  try {
    await mkdir(folder);
    let last = "";
    for (const [i, from] of paths.entries()) {
      say(paths.length > 1 ? `Copying ${i + 1} of ${paths.length}…` : `Copying ${nameOf(from)}…`);
      const name = nameOf(from);
      const dot = name.lastIndexOf(".") > 0 ? name.lastIndexOf(".") : name.length;
      for (let n = 1; ; n++) {
        last = `${folder}/${n > 1 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : name}`;
        try { await copyPath(from, last); break; } catch (e) {
          if ((e as { kind?: string } | null)?.kind !== "AlreadyExists" || n > 50) throw e;
        }
      }
    }
    await useLibrary.getState().look(root);
    // Copied all the same: an agent can use them.
    const unknown = paths.map(nameOf).filter((n) => !kindOf(n));
    if (unknown.length) {
      window.dispatchEvent(new CustomEvent("spark:toast:info", { detail: {
        title: unknown.length > 1 ? `${unknown.length} files have no view here` : `${unknown[0]} has no view here`,
        body: `${unknown.length > 1 ? `${unknown.slice(0, 3).join(", ")}${unknown.length > 3 ? " and others are" : " are"}` : "It is"} in the media folder, where agents can use ${unknown.length > 1 ? "them" : "it"}.`,
      } }));
    } else if (paths.length === 1) putOnStage(last);
  } catch (e) {
    window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: "Could not add the files", body: hostErrorMessage(e) } }));
  } finally {
    say(null);
  }
}

function MediaList({ root, activePath }: { root: string; activePath?: string }) {
  const { media, error } = useMedia(root);
  const [copying, setCopying] = useState<string | null>(null);
  /** The one tile that Tab comes to. The arrow keys go on from there. */
  const [at, setAt] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [only, setOnly] = useState<Kind | null>(null);
  const [query, setQuery] = useState("");
  const [upTo, setUpTo] = useState(PAGE);
  const counts = useMemo(() => {
    const all = new Map<Kind, number>();
    for (const m of media ?? []) { const k = kindOf(m.path)!; all.set(k, (all.get(k) ?? 0) + 1); }
    return all;
  }, [media]);
  const kind = only && counts.has(only) ? only : null;
  const q = query.trim().toLowerCase();
  const shown = (media ?? []).filter((m) => (!kind || kindOf(m.path) === kind) && (!q || m.path.slice(root.length).toLowerCase().includes(q)));
  const seen = shown.slice(0, upTo);
  const stop = [at, activePath].find((p) => p && seen.some((m) => m.path === p)) ?? seen[0]?.path;
  const twins = useMemo(() => {
    const names = (media ?? []).map((m) => nameOf(m.path));
    return new Set(names.filter((n, i) => names.indexOf(n) !== i));
  }, [media]);
  const folderOf = (path: string) => (twins.has(nameOf(path)) ? path.slice(root.replace(/[\\/]$/, "").length + 1, -nameOf(path).length - 1) || "the project's folder" : undefined);
  const onArrow = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tiles = [...e.currentTarget.querySelectorAll<HTMLElement>(".tile")];
    const i = tiles.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const wide = tiles.filter((t) => t.offsetTop === tiles[0].offsetTop).length;
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + wide, ArrowUp: i - wide, Home: 0, End: tiles.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    tiles[to]?.focus();
  };
  const more = () => {
    const next = shown[upTo]?.path;
    setUpTo(upTo + PAGE);
    setTimeout(() => grid.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next)}"]`)?.focus());
  };
  return (
    <section className="lib" aria-label="Media">
      <header className="lib__head">
        <h2>Media</h2>
        <span>{media?.length || ""}</span>
        {isTauri && <button type="button" className="icon-btn" aria-label="Add files" title="Copy files into this project" disabled={copying !== null} onClick={() => void bringIn(root, setCopying)}><Icon name="plus" size={14} /></button>}
      </header>
      {counts.size > 1 && (
        <div className="lib__kinds" role="group" aria-label="Show">
          <button type="button" aria-pressed={!kind} onClick={() => setOnly(null)}>All</button>
          {KINDS.filter((k) => counts.has(k.id)).map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} title={`${k.label}, ${counts.get(k.id)}`} aria-label={`${k.label}, ${counts.get(k.id)}`} onClick={() => { setOnly(kind === k.id ? null : k.id); setUpTo(PAGE); }}>
              <Icon name={k.icon} size={15} />
            </button>
          ))}
        </div>
      )}
      {(media?.length ?? 0) >= MANY && (
        <input type="search" className="tlist__find" placeholder="Find media" aria-label="Find media" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }} />
      )}
      <div className="lib__rows">
        {copying && <p className="tlist__none" role="status">{copying}</p>}
        {!media && <p className="tlist__none">Looking for media…</p>}
        {error !== null && (
          <div className="tlist__none" role="alert">
            <p>{(error as { kind?: string } | null)?.kind === "NotFound" ? "The project's folder is not there. It may have been moved, or its drive is not connected." : `The media could not be read. ${hostErrorMessage(error)}`}</p>
            <button type="button" className="director__link" onClick={() => void useLibrary.getState().look(root)}>Try again</button>
          </div>
        )}
        {media && error === null && media.length === 0 && <p className="tlist__none">Films, pictures, 3D models, sound and documents in this project show here. Ask an agent to make one{isTauri ? ", or add files with the plus" : ""}.</p>}
        {media && media.length > 0 && shown.length === 0 && <p className="tlist__none">Nothing here has that name.</p>}
        <div className="lib__grid" ref={grid} onKeyDown={onArrow} onFocus={(e) => setAt((e.target as HTMLElement).dataset.path ?? null)}>
          {seen.map((m) => <Tile key={m.path} file={m} front={m.path === activePath} folder={folderOf(m.path)} tabIndex={m.path === stop ? 0 : -1} />)}
        </div>
        {shown.length > upTo && <button type="button" className="director__link lib__more" onClick={more}>Show {Math.min(PAGE, shown.length - upTo)} more</button>}
      </div>
    </section>
  );
}

export const Library = memo(function Library({ activePath }: { activePath?: string }) {
  const root = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.rootPath ?? null);
  return (
    <div className="studio-side">
      <ThreadList />
      {root && <MediaList key={root} root={root} activePath={activePath} />}
    </div>
  );
});
