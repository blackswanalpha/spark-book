/* Test support for the text surfaces: jsdom has no layout and no media
   queries, and both CodeMirror and ProseMirror ask for them. */
import { vi } from "vitest";
import type { ReactElement } from "react";
import { render, cleanup } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { useDocs, type DocInit } from "@store/documents";
import { ThemeProvider } from "@theme/ThemeProvider";

// Mounting a whole surface takes over a second on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
window.matchMedia = () => ({
  matches: false,
  addListener() {}, removeListener() {},
  addEventListener() {}, removeEventListener() {},
}) as unknown as MediaQueryList;

export function resetDocs(): void {
  cleanup();
  useDocs.setState({ docs: {}, order: [], active: null, parked: {}, history: {} });
}

export const openDoc = (init: Partial<DocInit>): string => useDocs.getState().open({ name: "a.txt", ...init });

export const docOf = (id: string) => useDocs.getState().docs[id];

export const mount = (surface: ReactElement) => render(<ThemeProvider>{surface}</ThemeProvider>);

/** The mounted CodeMirror view. */
export function cmView(root: ParentNode = document): EditorView {
  return EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor")!)!;
}
