/* sparkBook · PdfReader.test.tsx
   A page's own /Rotate against the reader's rotate button. pdf.js is
   faked down to the geometry it reports; painting is checked in a real
   browser, since jsdom has no canvas. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const file = vi.hoisted(() => ({ rotate: 0, pages: 1 }));

/** pdf.js: an omitted rotation means the page's own, a given one replaces it. */
vi.mock("pdfjs-dist", () => {
  const page = () => ({
    rotate: file.rotate,
    getViewport: ({ scale, rotation = file.rotate }: { scale: number; rotation?: number }) => (
      rotation % 180 === 0
        ? { width: 400 * scale, height: 300 * scale }
        : { width: 300 * scale, height: 400 * scale }
    ),
    getTextContent: async () => ({ items: [] }),
  });
  return {
    GlobalWorkerOptions: {},
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: file.pages,
        getPage: async () => page(),
        getOutline: () => new Promise((done) => setTimeout(() => done(null), 60)),
        destroy: async () => {},
      }),
    }),
  };
});
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoopObserver);
vi.stubGlobal("IntersectionObserver", NoopObserver);

import { useDocs } from "@store/documents";
import { PdfReader } from "./index";

async function shownPage(rotate: number): Promise<HTMLElement> {
  file.rotate = rotate;
  const id = useDocs.getState().open({ name: "a.pdf", path: "/a.pdf", mode: "pdf", raw: btoa("%PDF") });
  render(<PdfReader docId={id} />);
  const page = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(".pdfv__page");
    if (!el?.style.width) throw new Error("page not laid out yet");
    return el;
  });
  return page;
}

const shape = (el: HTMLElement) =>
  parseFloat(el.style.width) > parseFloat(el.style.height) ? "landscape" : "portrait";

beforeEach(() => {
  cleanup();
  file.pages = 1;
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
});

describe("PdfReader page rotation", () => {
  it.each([[0, "landscape"], [90, "portrait"], [180, "landscape"], [270, "portrait"]])(
    "lays out a /Rotate %i page the way the file asks",
    async (rotate, want) => {
      expect(shape(await shownPage(rotate))).toBe(want);
    },
  );

  it("turns the page further from where the file put it", async () => {
    const page = await shownPage(90);
    expect(shape(page)).toBe("portrait");
    fireEvent.click(screen.getByLabelText("Rotate"));
    await waitFor(() => expect(shape(page)).toBe("landscape"));
  });
});

it("comes back from another tab at the page and the zoom it was left at", async () => {
  file.rotate = 0;
  file.pages = 5;
  // jsdom lays nothing out: every page 300 high, one under the other, below
  // the line that is there while the document opens.
  const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) { return (Number(this.dataset.page ?? 1) - 1) * 300 + (document.querySelector(".pdfv__state") ? 94 : 0); });
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
  const id = useDocs.getState().open({ name: "a.pdf", path: "/a.pdf", mode: "pdf", raw: btoa("%PDF") });
  const scroller = () => document.querySelector<HTMLElement>(".pdfv__scroll")!;
  const { unmount } = render(<PdfReader docId={id} />);
  await waitFor(() => expect(document.querySelectorAll(".pdfv__page")).toHaveLength(5));
  await waitFor(() => expect(document.querySelector(".pdfv__state")).toBeNull());
  fireEvent.click(screen.getByLabelText("Zoom in"));
  scroller().scrollTop = 960;
  fireEvent.scroll(scroller());
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Page number").value).toBe("4"));
  unmount();
  render(<PdfReader docId={id} />);
  await waitFor(() => expect(scroller().scrollTop).toBe(960));
  expect(screen.getByLabelText<HTMLInputElement>("Page number").value).toBe("4");
  expect(screen.getByText("125%")).toBeTruthy();
  top.mockRestore();
  height.mockRestore();
});
