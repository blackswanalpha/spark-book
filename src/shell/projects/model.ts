/* ============================================================
   sparkBook · src/shell/projects/model.ts
   How a project reads in a list, how a list is searched, and what a
   new one may be called. No Tauri and no React.
   ============================================================ */
import type { Project } from "@store/projects";
import { fuzzyMatch } from "@shell/project/fuzzy";

/* ---------- Filter ---------- */

export interface Match {
  row: Project;
  /** Positions in `row.name` to highlight. */
  nameHits: number[];
}

/**
 * Rows matching `query` by name (fuzzy), path or branch (substring).
 * Name matches rank first; within each group the list order holds, so
 * pinned and recent projects stay where the user expects them.
 */
export function filterRows(
  rows: Project[],
  query: string,
  branches: ReadonlyMap<string, string | null> = new Map(),
): Match[] {
  const q = query.trim();
  if (!q) return rows.map((row) => ({ row, nameHits: [] }));
  const needle = q.toLowerCase();
  const byName: Match[] = [];
  const byOther: Match[] = [];
  for (const row of rows) {
    const m = fuzzyMatch(q, row.name);
    if (m) {
      byName.push({ row, nameHits: m.positions });
      continue;
    }
    const branch = branches.get(row.id) ?? "";
    if ((row.rootPath ?? "").toLowerCase().includes(needle) || branch.toLowerCase().includes(needle)) {
      byOther.push({ row, nameHits: [] });
    }
  }
  return [...byName, ...byOther];
}

/* ---------- Presentation ---------- */

/** Two letters for the avatar: word initials, else camelCase humps, else the first two. */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length >= 2) return (first(words[0]) + first(words[1])).toUpperCase();
  const w = words[0];
  const hump = [...w].slice(1).find((c) => /\p{Lu}/u.test(c));
  if (hump && !/^\p{Lu}+$/u.test(w)) return (first(w) + hump).toUpperCase();
  return [...w].slice(0, 2).join("").toUpperCase();
}

function first(s: string): string {
  return [...s][0] ?? "";
}

/** Avatar palette index for a project, stable across launches. */
export const AVATAR_COLORS = 8;
export function avatarIndex(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % AVATAR_COLORS;
}

/** `/home/me/code/app` → `~/code/app`. */
export function tildify(path: string, home: string | null): string {
  if (!home) return path;
  const h = home.replace(/[\\/]+$/, "");
  if (!h) return path;
  if (path === h) return "~";
  if (path.startsWith(`${h}/`) || path.startsWith(`${h}\\`)) return `~${path.slice(h.length)}`;
  return path;
}

export function parentOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (i < 0) return trimmed;
  if (i === 0) return trimmed[0];
  return trimmed.slice(0, i);
}

/** Where New Project and Clone suggest putting things: beside the latest project. */
export function suggestedLocation(rows: Project[], home: string | null): string {
  const latest = rows.filter((r) => r.rootPath).sort((a, b) => b.lastOpened - a.lastOpened)[0];
  return latest?.rootPath ? parentOf(latest.rootPath) : (home ?? "/");
}

/* ---------- Names ---------- */

/** Why `name` cannot be a folder name, or null. Mirrors the host's check. */
export function folderNameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Enter a name.";
  if (n === "." || n === "..") return "The name cannot be . or ..";
  if (new TextEncoder().encode(n).length > 255) return "The name is too long.";
  // eslint-disable-next-line no-control-regex
  if (/[\\/\u0000-\u001f\u007f]/.test(n)) return "The name cannot contain slashes.";
  return null;
}

/** The folder git would clone `url` into. */
export function repoName(url: string): string {
  const trimmed = url.trim().replace(/[\\/]+$/, "");
  const last = trimmed.split(/[/:\\]/).pop() ?? "";
  const name = last.replace(/\.git$/, "");
  return folderNameProblem(name) ? "" : name;
}
