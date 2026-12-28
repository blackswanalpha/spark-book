/* sparkBook · PdfReader.test.tsx
   A page's own /Rotate against the reader's rotate button. pdf.js is
   faked down to the geometry it reports; painting is checked in a real
   browser, since jsdom has no canvas. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const file = vi.hoisted(() => ({ rotate: 0 }));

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
        numPages: 1,
        getPage: async () => page(),
        getOutline: async () => null,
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
