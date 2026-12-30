/* sparkBook · src/ui/icons.test.tsx
   The pictures we ship are copies. They have to be the ones in the packs. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import * as phosphor from "@phosphor-icons/react";
import { getIconSvg } from "react-material-icon-theme";
import { Icon } from "./Icon";
import { LANG_ICON_NAME, PHOSPHOR_NAMES, PHOSPHOR_WEIGHTS } from "./iconNames";
import { LANG_ICONS } from "./langIcons";

describe("language icons", () => {
  it.each([...new Set([...Object.values(LANG_ICON_NAME), "file"])])("%s is the one in the pack", (name) => {
    expect(LANG_ICONS[name]).toBeTruthy();
    expect(LANG_ICONS[name]).toBe(getIconSvg(name));
  });
});

describe("Phosphor icons", () => {
  it.each(Object.entries({ regular: PHOSPHOR_NAMES, ...PHOSPHOR_WEIGHTS }))("in %s are drawn as the pack draws them", (w, names) => {
    const weight = w as "regular";
    for (const name of names) {
      const Theirs = phosphor[name as "Gear"];
      expect(renderToStaticMarkup(<Icon name={name} size={16} weight={weight} />))
        .toBe(renderToStaticMarkup(<Theirs size={16} weight={weight} color="currentColor" className="icon" aria-hidden />));
    }
  });
});
