#!/usr/bin/env node
/* ============================================================
   sparkBook · scripts/make-icons.mjs

   Takes the pictures named in src/ui/iconNames.ts out of the icon
   pack and writes them to src/ui/langIcons.ts. The pack holds more
   than a thousand, and importing it ships all of them.

   Run it after a change to those names or to the version of the pack:
   node scripts/make-icons.mjs (Node 22.18 or newer, which reads .ts).
   src/ui/icons.test.tsx fails when it was forgotten.
   ============================================================ */
import { writeFileSync } from "node:fs";
import { getIconSvg } from "react-material-icon-theme";
import { LANG_ICON_NAME } from "../src/ui/iconNames.ts";

/** A module with `entries` as the object `name`, sorted by key. */
function write(file, credit, name, type, entries) {
  const lines = [...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => {
    if (!value) throw new Error(`The pack has no icon "${key}"`);
    return `  ${JSON.stringify(key)}: ${JSON.stringify(value)},\n`;
  });
  writeFileSync(new URL(`../src/ui/${file}`, import.meta.url), `/* Made by scripts/make-icons.mjs. Do not edit.\n   ${credit} */\nexport const ${name}: ${type} = {\n${lines.join("")}};\n`);
}

const lang = new Set([...Object.values(LANG_ICON_NAME), "file"]);
write(
  "langIcons.ts",
  "From react-material-icon-theme, MIT License, Copyright (c) 2025 Qalxry.",
  "LANG_ICONS",
  "Record<string, string>",
  [...lang].map((name) => [name, getIconSvg(name)]),
);
