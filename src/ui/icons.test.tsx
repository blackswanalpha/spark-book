/* sparkBook · src/ui/icons.test.tsx
   The pictures we ship are copies. They have to be the ones in the pack. */
import { describe, expect, it } from "vitest";
import { getIconSvg } from "react-material-icon-theme";
import { LANG_ICON_NAME } from "./iconNames";
import { LANG_ICONS } from "./langIcons";

describe("language icons", () => {
  it.each([...new Set([...Object.values(LANG_ICON_NAME), "file"])])("%s is the one in the pack", (name) => {
    expect(LANG_ICONS[name]).toBeTruthy();
    expect(LANG_ICONS[name]).toBe(getIconSvg(name));
  });
});
