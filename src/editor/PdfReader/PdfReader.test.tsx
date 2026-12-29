/* sparkBook · PdfReader.test.tsx
   A page's own /Rotate against the reader's rotate button. pdf.js is
   faked down to the geometry it reports; painting is checked in a real
   browser, since jsdom has no canvas. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const file = vi.hoisted(() => ({ rotate: 0, pages: 1, drawn: 0, text: "", asked: {} as Record<string, unknown> }));

/** pdf.js: an omitted rotation means the page's own, a given one replaces it. */
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => {
  const page = () => ({
    rotate: file.rotate,
    getViewport: ({ scale, rotation = file.rotate }: { scale: number; rotation?: number }) => (
      rotation % 180 === 0
        ? { width: 400 * scale, height: 300 * scale }
        : { width: 300 * scale, height: 400 * scale }
    ),
    getTextContent: async () => ({ items: [{ str: file.text }] }),
    render: () => { file.drawn++; return { promise: Promise.resolve(), cancel() {} }; },
  });
  return {
    GlobalWorkerOptions: {},
    TextLayer: class {
      constructor(private at: { container: HTMLElement; textContentSource: { items: { str: string }[] } }) {}
      async render() {
        for (const { str } of this.at.textContentSource.items) {
          const span = document.createElement("span");
          span.textContent = str;
          this.at.container.append(span);
        }
      }
    },
    getDocument: (asked: Record<string, unknown>) => {
      file.asked = asked;
      return {
        promise: Promise.resolve({
          numPages: file.pages,
          getPage: async () => page(),
          getOutline: () => new Promise((done) => setTimeout(() => done(null), 60)),
        }),
        destroy: async () => {},
      };
    },
  };
});
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoopObserver);
/** Every observer that is looking, so a test can say what is in sight. */
const lookers = new Map<Element, (e: { isIntersecting: boolean }[]) => void>();
vi.stubGlobal("IntersectionObserver", class {
  constructor(private tell: (e: { isIntersecting: boolean }[]) => void) {}
  observe(el: Element) { lookers.set(el, this.tell); }
  disconnect() { for (const [el, tell] of lookers) if (tell === this.tell) lookers.delete(el); }
});
const inSight = (el: Element, isIntersecting: boolean) => act(async () => lookers.get(el)?.([{ isIntersecting }]));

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
  Object.assign(file, { pages: 1, drawn: 0, text: "" });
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

/* pdf.js decides by the address, and says no to the installed app's
   tauri://. Print colours were then guessed at, there and nowhere else. */
it("has the print profile loaded whatever address the app is served from", async () => {
  await shownPage(0);
  expect(file.asked).toMatchObject({ useWorkerFetch: true, iccUrl: expect.stringMatching(/pdfjs\/iccs\/$/), wasmUrl: expect.stringMatching(/pdfjs\/wasm\/$/) });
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

describe("PdfReader pages in sight", () => {
  it("gives a page's drawing back when it goes out of sight", async () => {
    const page = await shownPage(0);
    const canvas = page.querySelector("canvas")!;
    await inSight(page, true);
    await waitFor(() => expect(page.dataset.painted).toBe("true"));
    expect(canvas.width).toBe(400);
    await inSight(page, false);
    expect(canvas.width).toBe(0);
    expect(page.dataset.painted).toBeUndefined();
  });

  it("marks the words looked for, and leaves the drawing alone while the next ones are typed", async () => {
    file.text = "a red kite";
    const page = await shownPage(0);
    await inSight(page, true);
    await waitFor(() => expect(page.dataset.painted).toBe("true"));
    const field = screen.getByLabelText("Search the document");
    fireEvent.change(field, { target: { value: "red" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(page.querySelector(".is-hit")?.textContent).toBe("a red kite"));
    const drawn = file.drawn;
    fireEvent.change(field, { target: { value: "red k" } });
    fireEvent.change(field, { target: { value: "blue" } });
    await act(async () => {});
    expect(file.drawn).toBe(drawn);
    expect(page.querySelector(".is-hit")).not.toBeNull();
  });

  it("lists the matches beside the pages, and says so when there are none", async () => {
    file.text = "a red kite";
    await shownPage(0);
    const field = screen.getByLabelText("Search the document");
    fireEvent.change(field, { target: { value: "kite" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect((await screen.findByRole("list", { name: "Matches" })).closest(".pdfv__side")).not.toBeNull();
    fireEvent.change(field, { target: { value: "heron" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("No matches");
    expect(screen.queryByRole("list", { name: "Matches" })).toBeNull();
  });
});
