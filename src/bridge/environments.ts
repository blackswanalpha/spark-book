/* ============================================================
   sparkBook · src/bridge/environments.ts
   Typed bridge to src-tauri/src/environments.rs: what this computer is,
   the hosts in the user's ssh config, and the check of a machine.
   ============================================================ */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@bridge/commands";
import type { Address } from "@shell/ssh";

export interface LocalInfo { name: string; os: string }

/** Why a check failed. The words for it are in EnvironmentsPane. */
export type Why =
  | "noSsh" | "changedKey" | "unknownKey" | "signIn" | "noName"
  | "refused" | "noRoute" | "slow" | "noShell" | "other";

export type Checked =
  /** No agents is an empty list. Null is that its shell did not answer. */
  | { state: "connected"; os: string; agents: string[] | null }
  /** `said` is the last line from ssh. */
  | { state: "failed"; why: Why; said: string };

const host = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  isTauri ? invoke<T>(cmd, args) : Promise.reject(new Error("Environments need the desktop app."));

export const envLocal = (): Promise<LocalInfo> => host("env_local");
export const envHosts = (): Promise<string[]> => host("env_hosts");
/** Signs in once. Takes up to 20 seconds and asks the user nothing. */
export const envCheck = ({ host: name, user, port }: Address): Promise<Checked> => host("env_check", { host: name, user, port });
