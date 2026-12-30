/* ============================================================
   sparkBook · src/editor/MediaPlayer/exports.ts
   From a planned export to a terminal tab that runs it.
   ============================================================ */
import { isTauri, readDir } from "@bridge/commands";
import { ptyDefaultShell } from "@bridge/pty";
import { basename } from "@store/documents";
import { useTerminal } from "@store/terminal";
import { mode, setMode } from "@studio/mode";
import { commandLine, planExport, type ExportInput, type ExportKind, type Platform, type Shell } from "@/content/clips";
import { dirOf, sibling } from "./paths";

export type ExportRequest = Omit<ExportInput, "taken" | "takenFrames">;

export type ExportResult =
  /** Running in a terminal tab. */
  | { state: "running" }
  /** There is no terminal here: the command, to run by hand. */
  | { state: "shown"; command: string }
  | { state: "refused"; reason: string };

/** ffmpeg creates its file a moment after it starts. Until then a second
    export must not pick the same name. */
const RESERVE_MS = 10_000;
const reserved = new Map<string, number>();

function reservedIn(folder: string): string[] {
  const now = Date.now();
  const names: string[] = [];
  for (const [path, until] of reserved) {
    if (until < now) reserved.delete(path);
    else if (dirOf(path) === folder) names.push(basename(path));
  }
  return names;
}

const listed = (folder: string) => readDir(folder).then((all) => all.map((e) => e.name), () => []);

function platform(): Platform {
  const ua = navigator.userAgent;
  return /Windows/i.test(ua) ? "windows" : /Mac OS X|Macintosh/i.test(ua) ? "mac" : "linux";
}

async function shell(): Promise<Shell> {
  const windows = platform() === "windows";
  if (!isTauri) return windows ? "powershell" : "posix";
  const program = await ptyDefaultShell().catch(() => "");
  if (/pwsh|powershell/i.test(program)) return "powershell";
  return windows ? "cmd" : "posix";
}

export async function runExport(kind: ExportKind, path: string, request: ExportRequest): Promise<ExportResult> {
  const folder = dirOf(path);
  const frames = sibling(path, "frames");
  const [names, frameNames, sh] = await Promise.all([listed(folder), kind === "frame" ? listed(frames) : [], shell()]);
  const plan = planExport(kind, {
    ...request,
    taken: [...names, ...reservedIn(folder)],
    takenFrames: [...frameNames, ...reservedIn(frames)],
  });
  if ("unavailable" in plan) return { state: "refused", reason: plan.unavailable };
  const command = commandLine(plan, sh, platform());
  if (!isTauri) return { state: "shown", command };

  reserved.set(sibling(path, plan.output), Date.now() + RESERVE_MS);
  // The Studio has no terminal to show it in.
  if (mode() === "studio") setMode("terminal");
  const terminal = useTerminal.getState();
  terminal.open();
  terminal.addSession(folder, { name: plan.title, initialInput: `${command}\r` });
  return { state: "running" };
}
