/* ============================================================
   sparkBook · src/shell/omnibox/rows.ts
   What the search box offers for a query. Pure: the box gathers the
   sources, this ranks them, and the row says what to do.
   ============================================================ */
import type { CommandSpec } from "@commands/registry";
import type { Project } from "@store/projects";
import { CREATE, isFileName, type CreateKind } from "@shell/create";
import { fuzzyMatch, parseQuickOpen, rankFiles } from "@shell/project/fuzzy";
import { filterRows } from "@shell/projects/model";

export type Action =
  | { do: "command"; id: string }
  | { do: "project"; project: Project }
  | { do: "file"; path: string; line?: number; col?: number }
  | { do: "create"; kind: CreateKind; title: string }
  | { do: "createFile"; name: string };

export interface Row {
  id: string;
  title: string;
  /** Positions in `title` that match the query. */
  hits: number[];
  detail?: string;
  shortcut?: string;
  /** An icon name, or null for a file: its own icon comes from the name. */
  icon: string | null;
  action: Action;
}

export interface Group { title: string; rows: Row[] }

export interface Sources {
  commands: CommandSpec[];
  projects: Project[];
  frontId: string | null;
  /** The front project's folder and the files in it, relative to it. */
  root: string | null;
  files: string[];
  /** Absolute paths, newest first. */
  recents: string[];
}

const MAX = { files: 8, projects: 5, commands: 7 };

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
const folderOf = (path: string) => path.slice(0, -nameOf(path).length).replace(/[\\/]$/, "");

const commandRow = (c: CommandSpec, hits: number[] = []): Row => ({
  id: `cmd:${c.id}`, title: c.title, hits, detail: c.category, shortcut: c.shortcut,
  icon: c.icon ?? "command", action: { do: "command", id: c.id },
});

const projectRow = (p: Project, hits: number[] = []): Row => ({
  id: `project:${p.id}`, title: p.name, hits, detail: p.rootPath ?? "Files opened without a folder",
  icon: "folder", action: { do: "project", project: p },
});

function matchCommands(commands: CommandSpec[], q: string): { score: number; row: Row }[] {
  const needle = q.toLowerCase();
  return commands
    .flatMap((c) => {
      const m = fuzzyMatch(q, c.title);
      // Letters scattered over a title are a coincidence, not a match.
      const near = m && m.score > q.length * 2;
      if (near) return [{ score: m.score, row: commandRow(c, m.positions) }];
      const word = c.keywords?.some((k) => k.toLowerCase().startsWith(needle));
      return word || c.title.toLowerCase().includes(needle) ? [{ score: 1, row: commandRow(c) }] : [];
    })
    .sort((a, b) => b.score - a.score);
}

/** "post launch day" and "new post launch day" both name what to make. */
function parseCreate(q: string): { kind: CreateKind; title: string } | null {
  const m = /^(?:new\s+|create\s+)?(\S+)(?:\s+(.*))?$/i.exec(q);
  const word = m?.[1].toLowerCase() ?? "";
  if (word.length < 3) return null;
  const spec = CREATE.find((c) => c.label.startsWith(word)) ?? CREATE.find((c) => c.keywords.some((k) => k === word));
  return spec ? { kind: spec.id, title: (m?.[2] ?? "").trim() } : null;
}

const createRow = (kind: CreateKind, title: string): Row => {
  const spec = CREATE.find((c) => c.id === kind)!;
  return {
    id: `new:${kind}`, title: `New ${spec.label}${title ? ` “${title}”` : ""}`, hits: [], detail: spec.hint,
    icon: spec.icon, action: { do: "create", kind, title },
  };
};

export function rowsFor(input: string, s: Sources): Group[] {
  const q = input.trim();
  if (q.startsWith(">")) {
    const rest = q.slice(1).trim();
    const rows = rest ? matchCommands(s.commands, rest).map((m) => m.row) : s.commands.map((c) => commandRow(c));
    return [{ title: "Commands", rows }].filter((g) => g.rows.length > 0);
  }

  const fileRow = (path: string, hits: number[] = [], at?: { line?: number; col?: number }): Row => ({
    id: `file:${path}`, title: nameOf(path), hits, detail: folderOf(path), icon: null, action: { do: "file", path, ...at },
  });

  if (!q) {
    const others = s.projects.filter((p) => p.id !== s.frontId);
    return [
      { title: "Create", rows: CREATE.map((c) => createRow(c.id, "")) },
      { title: "Recent files", rows: s.recents.slice(0, 5).map((p) => fileRow(p)) },
      { title: "Projects", rows: others.slice(0, MAX.projects).map((p) => projectRow(p)) },
    ].filter((g) => g.rows.length > 0);
  }

  const at = parseQuickOpen(q);
  const base = s.root ? `${s.root.replace(/\/$/, "")}/` : "";
  const recentIn = s.recents.filter((p) => base && p.startsWith(base)).map((p) => p.slice(base.length));
  const files = rankFiles(at.text, s.files, recentIn, MAX.files).map(({ path, positions }) => {
    const start = path.length - nameOf(path).length;
    const row = fileRow(path, positions.filter((i) => i >= start).map((i) => i - start), at);
    return { ...row, id: `file:${base}${path}`, action: { ...row.action, path: base + path } as Action };
  });
  // Recent files elsewhere, which the project's own list cannot hold.
  const elsewhere = rankFiles(at.text, s.recents.filter((p) => !base || !p.startsWith(base)), [], 3).map((r) => fileRow(r.path));

  const wanted = parseCreate(q);
  const commands = matchCommands(s.commands, q);
  const groups: (Group & { score: number })[] = [
    { title: "Create", score: wanted ? 1000 : -1, rows: wanted ? [createRow(wanted.kind, wanted.title)] : [] },
    { title: "Commands", score: commands[0]?.score ?? 0, rows: commands.slice(0, MAX.commands).map((m) => m.row) },
    {
      title: "Projects", score: 500,
      rows: filterRows(s.projects, q).filter((m) => m.nameHits.length > 0 || q.length > 2).slice(0, MAX.projects).map((m) => projectRow(m.row, m.nameHits)),
    },
    { title: "Files", score: files.length ? fuzzyMatch(at.text, files[0].title)?.score ?? 0 : 0, rows: [...files, ...elsewhere] },
  ];
  groups.sort((a, b) => b.score - a.score);

  // Whatever was typed can always be the name of something new.
  const fresh: Row[] = [];
  if (isFileName(q)) {
    fresh.push({ id: "newfile", title: `New file “${q}”`, hits: [], icon: null, action: { do: "createFile", name: q } });
  } else if (!wanted) {
    for (const kind of ["post", "storyboard", "document"] as const) fresh.push(createRow(kind, q));
  }
  return [...groups, { title: "Start something called that", score: 0, rows: fresh }]
    .filter((g) => g.rows.length > 0)
    .map(({ title, rows }) => ({ title, rows }));
}
