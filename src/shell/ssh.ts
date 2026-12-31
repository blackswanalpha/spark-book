/* ============================================================
   sparkBook · src/shell/ssh.ts
   What the user types about a machine, made into an address, and an
   address made into the command that a terminal types. Everything here
   ends in a shell, so nothing gets past `readAddress` that ssh could take
   for an option or a shell for more than a name. The host holds to the
   same rules (src-tauri/src/environments.rs).
   ============================================================ */
import { quoteArg } from "@/content/clips";

/** A machine as ssh is told about it. What is null is left to the user's
    own ssh config. */
export interface Address {
  host: string;
  user: string | null;
  port: number | null;
  /** Where shells and agents start there. Null is the home folder. */
  folder: string | null;
}

export type AddressField = keyof Address;
export type Typed = Record<AddressField, string>;

const USER = /^(?!-)[A-Za-z0-9._-]{1,255}$/;
const HOST = /^(?!-)[A-Za-z0-9._:-]{1,255}$/;
/** The command is typed, so these would act as keys, inside quotes too. */
// eslint-disable-next-line no-control-regex
const KEYS = /[\u0000-\u001f\u007f-\u009f]/;
/** A terminal takes 4095 bytes before its shell reads, and quotes add up. */
const MAX_FOLDER = 500;

const WINDOWS = /Windows/i.test(navigator.userAgent);

/** The address in these fields, or the first field that is wrong. */
export function readAddress(typed: Typed, windows = WINDOWS): Address | { field: AddressField; problem: string } {
  let host = typed.host.trim();
  let user = typed.user.trim();
  let port = typed.port.trim();
  const folder = typed.folder.trim();

  // dev@build.example.com:2222 in one go, as people write it.
  const at = host.lastIndexOf("@");
  if (at >= 0) {
    user ||= host.slice(0, at);
    host = host.slice(at + 1);
  }
  // One colon is a port. More are an IPv6 address, which has its port
  // behind brackets.
  const parts = /^(?:\[([^\]]*)\]|([^:]*))(?::([^:]*))?$/.exec(host);
  if (parts) {
    host = parts[1] ?? parts[2];
    port ||= parts[3] ?? "";
  }

  if (!host) return { field: "host", problem: "Enter a host." };
  if (!HOST.test(host)) return { field: "host", problem: "A host has only letters, digits, dots, dashes and underscores. A dash cannot be first." };
  if (user && !USER.test(user)) return { field: "user", problem: "A user name has only letters, digits, dots, dashes and underscores. A dash cannot be first." };
  if (port && !(/^\d{1,5}$/.test(port) && +port >= 1 && +port <= 65535)) return { field: "port", problem: "A port is a number from 1 to 65535." };
  if (folder.startsWith("-")) return { field: "folder", problem: "A folder cannot start with a dash." };
  if (KEYS.test(folder)) return { field: "folder", problem: "A folder cannot have line breaks or tabs in its name." };
  if (folder.length > MAX_FOLDER) return { field: "folder", problem: `A folder can have ${MAX_FOLDER} characters at most.` };
  // Windows' own prompt reads both of these inside quotes as well.
  if (windows && /["%]/.test(folder)) return { field: "folder", problem: "On Windows, a folder here cannot have \" or % in its name." };
  return { host, user: user || null, port: port ? +port : null, folder: folder || null };
}

/** dev@build.example.com:2222 */
export function addressText({ host, user, port }: Address): string {
  const name = port && host.includes(":") ? `[${host}]` : host;
  return `${user ? `${user}@` : ""}${name}${port ? `:${port}` : ""}`;
}

/** The machine's shell opens `~`, but not between quotes. */
function folderArg(folder: string): string {
  const [, home, rest] = /^(~\/|~$)?(.*)$/s.exec(folder)!;
  return (home ?? "") + (rest ? quoteArg(rest, "posix") : "");
}

/**
 * What the terminal types to get a shell on the machine, or `agent` in one.
 *
 * An agent is started by the user's own shell there with its startup files
 * read. A command given to ssh gets the short PATH of a shell without them,
 * which lacks the folders that npm and the installers add.
 */
export function sshCommand(to: Address, agent?: string, windows = WINDOWS): string {
  const cd = to.folder && `cd ${folderArg(to.folder)}`;
  const there = agent
    ? `${cd ? `${cd} && ` : ""}exec $SHELL -lic ${agent}`
    // The shell opens even when the folder is gone, below what cd says.
    : cd && `${cd}; exec $SHELL -l`;
  return [
    "ssh",
    there && "-t",
    to.port && `-p ${to.port}`,
    to.user ? `${to.user}@${to.host}` : to.host,
    there && (windows ? `"${there}"` : quoteArg(there, "posix")),
  ].filter(Boolean).join(" ");
}
