import { isMac } from "@shell/shortcuts";

/** A tooltip that names its key: `Bold (Ctrl+B)`, or `Bold (⌘B)` on a Mac. */
export function withKey(label: string, key: string): string {
  return `${label} (${isMac ? key.replace("Shift+", "⇧").replace(/^(⇧?)/, "$1⌘") : `Ctrl+${key}`})`;
}

/** Without a selection the same key opens the app's search. */
export const LINK_TITLE = withKey("Link", "K").replace(")", " on selected text)");
