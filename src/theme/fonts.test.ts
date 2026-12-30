/* A family that is named and has no file of ours costs WebKitGTK about
   40 ms for each size and weight. Eight of them froze the window while the
   terminal's text size changed. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/theme/tokens.css", "utf8");
const faces = css.match(/@font-face \{[^}]*\}/g) ?? [];
const list = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))![1].split(",").map((f) => f.trim());

it("names no font that is only there if the system has it", () => {
  const ours = ["JetBrains Mono Variable", ...faces.map((f) => f.match(/font-family: "([^"]+)"/)![1])];
  expect(list("--font-code").slice(0, -1).filter((f) => !ours.includes(f.slice(1, -1)))).toEqual([]);
  expect(list("--font-code").at(-1)).toBe("monospace");
  expect(list("--font-ui")).toEqual(['"Inter"', "system-ui", "sans-serif"]);
});

it("has the signs that coding agents and prompts draw with", () => {
  const ranges = faces.filter((f) => f.includes("sparkBook Symbols"))
    .flatMap((f) => f.match(/unicode-range: ([^;]+)/)![1].split(", "))
    .map((r) => r.slice(2).split("-").map((x) => parseInt(x, 16)));
  const has = (c: string) => ranges.some(([from, to = from]) => c.codePointAt(0)! >= from && c.codePointAt(0)! <= to);
  expect([..."●⏺⎿✳✻✽✢❯☐☒✔✗⏵⠋⣿╭─╯│█▌→↳…◐▸\ue0b0"].filter((c) => !has(c))).toEqual([]);
});
