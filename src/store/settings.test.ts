/* A section that did not change stays the object it was. All of them were
   made anew, so every open editor took a terminal setting for one of its own
   and built its theme and line numbers again at each step of the slider. */
import { expect, it } from "vitest";
import { useSettings } from "./settings";

it("changes only the section that was set", () => {
  const before = useSettings.getState().settings;
  useSettings.getState().setTerminal({ fontSize: before.terminal.fontSize + 1 });
  const after = useSettings.getState().settings;
  expect(after.terminal.fontSize).toBe(before.terminal.fontSize + 1);
  expect(after.editor).toBe(before.editor);
  expect(after.appearance).toBe(before.appearance);
  expect(after.workspace).toBe(before.workspace);
});
