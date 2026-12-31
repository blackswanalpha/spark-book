import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addressText, readAddress, sshCommand, type Address, type Typed } from "./ssh";

const typed = (over: Partial<Typed>): Typed => ({ host: "build.example.com", user: "", port: "", folder: "", ...over });
const read = (over: Partial<Typed>, windows = false) => readAddress(typed(over), windows);
const address = (over: Partial<Address> = {}): Address => ({ host: "build.example.com", user: null, port: null, folder: null, ...over });

/** What must not reach a shell or ssh as a name. */
const HOSTILE = ["-oProxyCommand=x", "a;b", "$(x)", "`x`", "a b", "a\nb", "'a'", "\"a\"", "a|b", "a&b", "a>b", "a/b", "é"];

describe("what is typed", () => {
  it("is an address, with what is empty left to the ssh config", () => {
    expect(read({ host: " build " })).toEqual(address({ host: "build" }));
    expect(read({ user: "dev", port: "2222", folder: "~/work" })).toEqual(address({ user: "dev", port: 2222, folder: "~/work" }));
  });

  it("can be the whole address in the host field", () => {
    expect(read({ host: "dev@build.example.com:2222" })).toEqual(address({ user: "dev", port: 2222 }));
    expect(read({ host: "dev@build.example.com:2222", user: "ops", port: "22" })).toEqual(address({ user: "ops", port: 22 }));
    expect(read({ host: "::1" })).toEqual(address({ host: "::1" }));
    expect(read({ host: "dev@[::1]:2222" })).toEqual(address({ host: "::1", user: "dev", port: 2222 }));
  });

  it.each(HOSTILE)("is no host or user when it is %j", (bad) => {
    expect(read({ host: bad })).toMatchObject({ field: "host" });
    expect(read({ user: bad })).toMatchObject({ field: "user" });
    expect(read({ host: `${bad}@build.example.com` })).toMatchObject({ field: "user" });
  });

  it("needs a host", () => {
    expect(read({ host: "  " })).toMatchObject({ field: "host", problem: "Enter a host." });
    expect(read({ host: "dev@" })).toMatchObject({ field: "host" });
  });

  it.each(["0", "65536", "-1", "22x", "1e3", "2.5", " 2 2"])("is no port when it is %j", (port) => {
    expect(read({ port })).toMatchObject({ field: "port" });
  });
  it.each(["1", "65535"])("is a port when it is %j", (port) => {
    expect(read({ port })).toMatchObject({ port: +port });
  });

  it("is no folder when a terminal or cd would take it for something else", () => {
    for (const folder of ["-P", "a\nb", "a\rrm", "a\tb", "a\u001b[A", "a\u0003", "x".repeat(501)]) expect(read({ folder })).toMatchObject({ field: "folder" });
    for (const folder of ["/srv/it's \"here\"", "/srv/$(x)", "/srv/a;b", "/srv/100%"]) expect(read({ folder })).toMatchObject({ folder });
  });

  it("is held to what Windows' prompt can quote, on Windows", () => {
    expect(read({ folder: "/srv/100%" }, true)).toMatchObject({ field: "folder" });
    expect(read({ folder: "/srv/\"a\"" }, true)).toMatchObject({ field: "folder" });
    expect(read({ folder: "/srv/it's" }, true)).toMatchObject({ folder: "/srv/it's" });
  });
});

describe("the address shown", () => {
  it("is the one ssh gets", () => {
    expect(addressText(address())).toBe("build.example.com");
    expect(addressText(address({ user: "dev", port: 2222 }))).toBe("dev@build.example.com:2222");
    expect(addressText(address({ host: "::1", port: 22 }))).toBe("[::1]:22");
    expect(addressText(address({ host: "::1" }))).toBe("::1");
  });
});

describe("the command", () => {
  it("is plain ssh when there is nothing to do there", () => {
    expect(sshCommand(address({ host: "build" }), undefined, false)).toBe("ssh build");
    expect(sshCommand(address({ user: "dev", port: 2222 }), undefined, false)).toBe("ssh -p 2222 dev@build.example.com");
  });

  it("is one argument for Windows' prompt", () => {
    expect(sshCommand(address({ host: "build", folder: "~/my work" }), "claude", true))
      .toBe("ssh -t build \"cd ~/'my work' && exec $SHELL -lic claude\"");
  });
});

/* Quoted once for the shell there and once for the shell here, so the one
   proof is to let real shells read it. `ssh` is a script that notes its
   arguments and runs the last one the way sshd does. */
describe.skipIf(process.platform === "win32")("the command, typed into a shell", () => {
  let root: string;
  const FOLDERS = ["my work", "it's", "a;touch pwned", "$(touch pwned)", "`touch pwned`", "say \"hi\"", "back\\slash", "a && b", "!x", "*", "~"];
  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "spark-ssh-")));
    for (const f of FOLDERS) mkdirSync(path.join(root, "home", f), { recursive: true });
    mkdirSync(path.join(root, "bin"));
    const script = (name: string, text: string) => {
      writeFileSync(path.join(root, "bin", name), `#!/bin/sh\n${text}\n`);
      chmodSync(path.join(root, "bin", name), 0o755);
    };
    script("ssh", 'for a; do last=$a; done\necho "$#:$1:$2"\ncd "$HOME" && exec /bin/sh -c "$last"');
    // The user's shell there: it says where it was started and with what.
    script("shell", 'pwd\necho "$@"');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const type = (to: Address, agent?: string) =>
    execFileSync("/bin/sh", ["-c", sshCommand(to, agent, false)], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      env: { HOME: path.join(root, "home"), SHELL: path.join(root, "bin", "shell"), PATH: `${path.join(root, "bin")}:/usr/bin:/bin` },
    }).trimEnd().split("\n");

  it.each(FOLDERS)("starts in the folder %j and runs nothing else", (name) => {
    const folder = `${root}/home/${name}`;
    expect(type(address({ host: "build", folder }), "claude")).toEqual(["3:-t:build", folder, "-lic claude"]);
    expect(type(address({ host: "build", folder: `~/${name}` }))).toEqual(["3:-t:build", folder, "-l"]);
    expect(execFileSync("find", [root, "-name", "pwned"], { encoding: "utf8" })).toBe("");
  });

  it("goes to the home folder as ~", () => {
    expect(type(address({ host: "build", folder: "~" }))[1]).toBe(path.join(root, "home"));
  });

  it("opens a shell when the folder is gone, but starts no agent in another", () => {
    const gone = address({ host: "build", folder: "/no/such/folder" });
    expect(type(gone)).toEqual(["3:-t:build", path.join(root, "home"), "-l"]);
    expect(() => type(gone, "claude")).toThrow();
  });
});
