/* Links in the Markdown preview. The webview is the whole app: letting a
   link navigate it threw away every unsaved tab. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";

const host = vi.hoisted(() => ({ isTauri: true }));

vi.mock("@bridge/commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bridge/commands")>();
  return {
    ...actual,
    get isTauri() { return host.isTauri; },
    openUrl: vi.fn(async () => undefined),
    openWithOS: vi.fn(async () => undefined),
  };
});
vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async () => ({ id: "x", mode: "markdown" })) }));

import { openUrl, openWithOS } from "@bridge/commands";
import { openPath } from "@shell/openDocument";
import { mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { MarkdownEditor } from "./index";

const windowOpen = vi.spyOn(window, "open").mockReturnValue(null);
const toasts = vi.fn();
window.addEventListener("spark:toast:error", (e) => toasts((e as CustomEvent).detail));

beforeEach(() => {
  resetDocs();
  vi.clearAllMocks();
  host.isTauri = true;
});

/** Render `raw` and return the preview's only link and its scroller. */
function preview(raw: string, path: string | null = "/proj/docs/guide.md") {
  const { container } = mount(<MarkdownEditor docId={openDoc({ name: "guide.md", path, raw })} />);
  return {
    link: container.querySelector<HTMLAnchorElement>(".md-rendered a")!,
    pane: container.querySelector<HTMLElement>(".md-editor__preview")!,
  };
}

/** Click, and report whether the webview was left to follow the link. */
function navigates(el: Element, init?: MouseEventInit): boolean {
  return fireEvent.click(el, init);
}

describe("web and mail links", () => {
  it("open outside the app", () => {
    const { link } = preview("[x](https://e.x/?a=1&b=2)");
    expect(navigates(link)).toBe(false);
    expect(openUrl).toHaveBeenCalledWith("https://e.x/?a=1&b=2");
  });

  it("open in a new tab when there is no host", () => {
    host.isTauri = false;
    const { link } = preview("[x](https://e.x/)");
    expect(navigates(link)).toBe(false);
    expect(windowOpen).toHaveBeenCalledWith("https://e.x/", "_blank", "noopener");
  });

  it("follow a click on formatting inside the link, with any modifier or the middle button", () => {
    const { link } = preview("[**x**](https://e.x/)");
    expect(navigates(link.querySelector("strong")!, { ctrlKey: true })).toBe(false);
    expect(fireEvent(link, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    expect(openUrl).toHaveBeenCalledTimes(2);
  });

  it("leave a right click to the context menu", () => {
    const { link } = preview("[x](https://e.x/)");
    fireEvent(link, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 }));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("hand mail to the host with its subject and body", () => {
    navigates(preview("[x](mailto:a@e.x?subject=hi&body=there)").link);
    expect(openUrl).toHaveBeenCalledWith("mailto:a@e.x?subject=hi&body=there");
    expect(openWithOS).not.toHaveBeenCalled();
  });
});

describe("links to files", () => {
  it.each([
    ["other.md", "/proj/docs/guide.md", "/proj/docs/other.md"],
    ["./a/../b.md#part", "/proj/docs/guide.md", "/proj/docs/b.md"],
    ["../../../top%20level.md?x", "/proj/docs/guide.md", "/top level.md"],
    ["/etc/hosts", "/proj/docs/guide.md", "/etc/hosts"],
    ["../b.md", "C:\\proj\\docs\\guide.md", "C:\\proj\\b.md"],
    ["100%.md", "/guide.md", "/100%.md"],
  ])("resolve %s from %s", (href, from, to) => {
    expect(navigates(preview(`[x](${href})`, from).link)).toBe(false);
    expect(openPath).toHaveBeenCalledWith(to);
  });

  it("say so when the file cannot be opened", async () => {
    vi.mocked(openPath).mockRejectedValueOnce({ kind: "NotFound", path: "/proj/docs/gone.md" });
    navigates(preview("[x](gone.md)").link);
    await waitFor(() => expect(toasts).toHaveBeenCalled());
  });

  it("say so when the document has no folder yet", () => {
    expect(navigates(preview("[x](other.md)", null).link)).toBe(false);
    expect(openPath).not.toHaveBeenCalled();
    expect(toasts).toHaveBeenCalled();
  });
});

describe("links within the page", () => {
  it("scroll the pane to the heading, counting repeated headings", () => {
    const { link, pane } = preview("[x](#set-up--run-1)\n\n# Set up & run\n\n# Set up & `run`\n");
    const headings = pane.querySelectorAll("h1");
    headings[1].getBoundingClientRect = () => new DOMRect(0, 500, 10, 10);
    pane.getBoundingClientRect = () => new DOMRect(0, 100, 10, 10);
    pane.scrollTop = 30;
    expect(navigates(link)).toBe(false);
    expect(pane.scrollTop).toBe(430);
  });

  it("arrive even when blocks on the way turn out taller than assumed", async () => {
    const { link, pane } = preview("[x](#there)\n\n# There\n");
    let real = 700; // where the heading is, two frames after the pane gets near it
    let frames = 0;
    const frame = () => { if (pane.scrollTop >= 300) frames++; requestAnimationFrame(frame); };
    frame();
    pane.getBoundingClientRect = () => new DOMRect(0, 0, 10, 10);
    pane.querySelector("h1")!.getBoundingClientRect = () => new DOMRect(0, (frames < 3 ? 400 : real) - pane.scrollTop, 10, 10);
    navigates(link);
    await waitFor(() => expect(pane.scrollTop).toBe(700));
    await new Promise((done) => setTimeout(done, 400));
    real = 900;
    await new Promise((done) => setTimeout(done, 100));
    expect(pane.scrollTop).toBe(700); // settled: later changes are the reader's
  });

  it("go nowhere for a heading that is not there", () => {
    const { link, pane } = preview("[x](#nope)");
    pane.scrollTop = 30;
    expect(navigates(link)).toBe(false);
    expect(pane.scrollTop).toBe(30);
  });
});
