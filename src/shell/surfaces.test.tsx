/* sparkBook — the editor in the window: ready when its view is chosen. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";

vi.mock("./home/Home", () => ({ Home: () => <p>Home</p> }));

import App from "../App";
import { useDocs } from "@store/documents";
import { openDoc, resetDocs } from "@editor/shared/text/testing";

const has = (selector: string) => document.querySelector(selector) !== null;

let id: string;
beforeEach(async () => {
  localStorage.clear();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.scrollIntoView ??= () => {};
  render(<App />);
  await waitFor(() => expect(document.body.textContent).toContain("Home"));
  act(() => { id = openDoc({ name: "a.md", raw: "# A\n", mode: "markdown" }); });
});
afterEach(resetDocs);

describe("rich text", () => {
  it("is there at once, without a word that it opens", async () => {
    // It is read a moment after the start.
    await import("@editor/RichEditor");
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    act(() => useDocs.getState().setMode(id, "rich"));
    expect(has(".app__surface-loading")).toBe(false);
    expect(has(".rich-editor")).toBe(true);
  });
});
