/* sparkBook — every window call the app makes is one the host lets it make.
   A call that is not allowed is refused at run time, and only there: the
   Maximize button did nothing for as long as its permission was missing. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import capability from "../../src-tauri/capabilities/default.json";

const SRC = path.resolve(__dirname, "..");
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));

/** What `core:default` lets a window ask about itself. */
const READS = /^(is[A-Z]|scaleFactor$|inner|outer|title$|theme$)/;
const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The methods called on the current window, by file. */
function calls(source: string): string[] {
  const names = [...source.matchAll(/(\w+) = getCurrentWindow\(\);/g)].map((m) => m[1]);
  const on = ["getCurrentWindow\\(\\)", ...names.map((n) => `\\b${n}`)].join("|");
  return [...source.matchAll(new RegExp(`(?:${on})\\.(\\w+)\\(`, "g"))].map((m) => m[1]);
}

describe("window permissions", () => {
  const used = files.flatMap((file) => calls(readFileSync(path.join(SRC, file), "utf8")).map((method) => ({ file, method })))
    .filter(({ method }) => !READS.test(method) && !method.startsWith("on"));

  it("finds the calls", () => {
    expect(used.map((u) => u.method)).toEqual(expect.arrayContaining(["minimize", "toggleMaximize", "close", "destroy", "setTitle"]));
  });

  it.each(used)("$method, called in $file, is allowed", ({ method }) => {
    expect(capability.permissions).toContain(`core:window:allow-${kebab(method)}`);
  });
});
