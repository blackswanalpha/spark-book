#!/usr/bin/env node
/* ============================================================
   sparkBook · scripts/make-icons.mjs

   Takes the pictures named in src/ui/iconNames.ts out of the icon
   packs and writes them to src/ui/langIcons.ts and iconPaths.ts.
   Importing the packs ships more: every language there is, and each
   Phosphor icon in six weights.

   Run it after a change to those names or to the version of a pack:
   node scripts/make-icons.mjs (Node 22.18 or newer, which reads .ts).
   src/ui/icons.test.tsx fails when it was forgotten.
   ============================================================ */
import { writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as phosphor from "@phosphor-icons/react";
import { getIconSvg } from "react-material-icon-theme";
import { LANG_ICON_NAME, PHOSPHOR_NAMES, PHOSPHOR_WEIGHTS } from "../src/ui/iconNames.ts";

/** An object with a picture for each of `names`, sorted. */
function pictures(names, picture) {
  return Object.fromEntries([...new Set(names)].sort().map((name) => {
    const drawn = picture(name);
    if (!drawn) throw new Error(`The pack has no icon "${name}", or one of another make`);
    return [name, drawn];
  }));
}

/** The one path that the icon is, in `weight`. */
const pathOf = (weight) => (name) =>
  phosphor[name] && /^<svg[^>]*><path d="([^"]+)"><\/path><\/svg>$/.exec(renderToStaticMarkup(createElement(phosphor[name], { weight })))?.[1];

function write(file, credit, code) {
  writeFileSync(new URL(`../src/ui/${file}`, import.meta.url), `/* Made by scripts/make-icons.mjs. Do not edit.\n   ${credit} */\n${code};\n`);
}

write(
  "langIcons.ts",
  "From react-material-icon-theme, MIT License, Copyright (c) 2025 Qalxry.",
  `export const LANG_ICONS: Record<string, string> = ${JSON.stringify(pictures([...Object.values(LANG_ICON_NAME), "file"], getIconSvg), null, 2)}`,
);
write(
  "iconPaths.ts",
  "From @phosphor-icons/react, MIT License, Copyright (c) 2020 Phosphor Icons.",
  `export const ICON_PATHS = ${JSON.stringify({
    regular: pictures(PHOSPHOR_NAMES, pathOf("regular")),
    fill: pictures(PHOSPHOR_WEIGHTS.fill, pathOf("fill")),
    bold: pictures(PHOSPHOR_WEIGHTS.bold, pathOf("bold")),
  }, null, 2)}`,
);
