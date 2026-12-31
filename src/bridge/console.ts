/* ============================================================
   sparkBook · src/bridge/console.ts
   Typed bridge to src-tauri/src/console: what coding agents did in a
   project, which of them run now, and how its repositories stand. All of
   it is read from this computer. Only `consolePulls` asks GitHub, through
   the user's own `gh`, and only when the user wants it.
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@bridge/commands";
import type { AgentId } from "../agents/thread";

/* Every time is epoch ms. Every path is absolute. */

export interface PullLink { number: number; url: string; /** owner/name */ repo: string }

/** A conversation with an agent, as the list shows it. */
export interface SessionCard {
  agent: AgentId;
  id: string;
  /** Where the agent was started. It resumes from there and nowhere else. */
  cwd: string;
  title: string;
  lastPrompt: string | null;
  /** The agent's own words on where things stand, if it wrote any. */
  recap: string | null;
  branch: string | null;
  started: number;
  updated: number;
  /** What the user sent, counted. Null when that is not known. */
  prompts: number | null;
  pulls: PullLink[];
  /** US dollars, as the agent itself wrote it down. Null when it did not. */
  cost: number | null;
  /** Size of the transcript. */
  bytes: number;
}

export interface Prompt { at: number; text: string }
export interface TouchedFile { path: string; edits: number }
export interface MadeLink { url: string; title: string | null }

/** A whole conversation, read through once. */
export interface SessionDetail {
  /** What the user sent, oldest first. */
  prompts: Prompt[];
  recaps: Prompt[];
  /** Files changed with the agent's own edit tools. What a shell command
      wrote is not among them. */
  files: TouchedFile[];
  /** Pages the agent published. */
  links: MadeLink[];
  pulls: PullLink[];
  models: string[];
  /** Shell commands it ran. */
  commands: number;
  /** Time the agent worked, without the waits in between. */
  worked: number;
  cost: number | null;
  tokens: { input: number; output: number; cached: number } | null;
  /** The transcript is longer than what was read. */
  truncated: boolean;
}

export interface Hit {
  agent: AgentId;
  id: string;
  at: number;
  who: "you" | "agent";
  /** The words around the match. */
  text: string;
}

/** A calendar day of this computer: "2026-12-31". */
export interface DayCount { day: string; prompts: number }

/** An agent that runs now, here or in any other terminal. */
export interface LiveAgent {
  agent: AgentId;
  session: string;
  pid: number;
  cwd: string;
  name: string | null;
  status: "busy" | "waiting" | "idle";
  /** Since when it has that status. */
  since: number;
  /** The host's id of the sparkBook terminal it runs in, if it does. */
  terminal: string | null;
  /** A person has it in front of them. The others run in the background or for
      a program, and have their session open all the same. */
  attended: boolean;
}

/** What a terminal of this window is being used for. */
export interface ShellUse {
  /** The host's id, as in `hostSession`. */
  id: string;
  /** Something was typed or pasted into it since it started. */
  used: boolean;
  /** A program other than the shell has the keyboard. */
  busy: boolean;
  /** Its name while it does. */
  program: string | null;
}

export type ChangeKind = "added" | "changed" | "deleted" | "renamed" | "untracked" | "conflict";
export interface ChangedFile { path: string; kind: ChangeKind; staged: boolean }
export interface Worktree { path: string; branch: string | null; /** Files not committed. Null when that was not looked at. */ changed: number | null }

export interface Repo {
  root: string;
  name: string;
  /** Null on a detached head. */
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changed: ChangedFile[];
  /** How many files changed, also those left out of `changed`. */
  total: number;
  /** The others of the same repository, without this one. */
  worktrees: Worktree[];
  /** The page of the repository, when its remote has one. */
  web: string | null;
}

export interface Commit {
  repo: string;
  hash: string;
  subject: string;
  author: string;
  at: number;
  /** Branches and tags on it. */
  refs: string[];
}

export type Checks = "passing" | "failing" | "running" | "none";
export interface Pull {
  number: number;
  title: string;
  url: string;
  state: "open" | "draft" | "merged" | "closed";
  branch: string;
  updated: number;
  checks: Checks;
}

async function host<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauri) return invoke<T>(cmd, args);
  // A browser tab has no agents and no git, so it shows a project made up for it.
  return (await import("./console.mock")).answer<T>(cmd, args);
}

/** Every session started in `root` or below it, the latest first. */
export const consoleSessions = (root: string): Promise<SessionCard[]> => host("console_sessions", { root });
export const consoleSession = (agent: AgentId, id: string): Promise<SessionDetail> => host("console_session", { agent, id });
/** Sessions of `root` in which `query` was said, by either side. */
export const consoleSearch = (root: string, query: string): Promise<{ hits: Hit[]; truncated: boolean }> =>
  host("console_search", { root, query });
/** The days on which something was asked in `root`, oldest first. */
export const consoleActivity = (root: string): Promise<DayCount[]> => host("console_activity", { root });
export const consoleLive = (root: string): Promise<LiveAgent[]> => host("console_live", { root });
/** The repository `root` is in, or those in the folders below it. */
export const consoleRepos = (root: string): Promise<Repo[]> => host("console_repos", { root });
/** The latest commits of `repos` on any branch, newest first. */
export const consoleCommits = (repos: string[], limit = 200): Promise<Commit[]> => host("console_commits", { repos, limit });
/** Goes over the network, with the user's own `gh`. */
export const consolePulls = (repo: string): Promise<Pull[]> => host("console_pulls", { repo });
export const ptyUse = (): Promise<ShellUse[]> => host("pty_use");
