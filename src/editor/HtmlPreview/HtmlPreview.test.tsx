import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

const host = vi.hoisted(() => ({ read: vi.fn(async (path: string) => `/* ${path} */`), picture: vi.fn(async (_path: string) => "cGlj") }));
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  readFile: host.read,
  readFileBase64: host.picture,
}));
import { cmView, docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { HtmlPreview } from "./index";

beforeEach(() => { resetDocs(); vi.clearAllMocks(); });

it("runs the previewed page's scripts in an origin that cannot reach the app", () => {
  mount(<HtmlPreview docId={openDoc({ name: "p.html", raw: "<p>x</p>", mode: "html" })} />);
  const frame = document.querySelector("iframe")!;
  const allowed = frame.getAttribute("sandbox")!.split(" ");
  expect(allowed).toContain("allow-scripts");
  expect(allowed).not.toContain("allow-same-origin");
  expect(allowed.filter((a) => a.startsWith("allow-top-navigation"))).toEqual([]);
});

describe("with the source hidden", () => {
  const hide = () => fireEvent.click(screen.getByRole("button", { name: /hide code/i }));
  const send = (name: string, detail = {}) => act(() => { window.dispatchEvent(new CustomEvent(name, { detail, cancelable: true })); });
  const open = () => {
    const id = openDoc({ name: "p.html", raw: "<p>x</p>", mode: "html" });
    mount(<HtmlPreview docId={id} />);
    act(() => cmView().dispatch({ changes: { from: 4, insert: "y" } }));
    hide();
    return id;
  };

  it("Edit > Undo still undoes the last edit", () => {
    const id = open();
    expect(docOf(id).raw).toBe("<p>xy</p>");
    send("spark:surface:undo", { docId: id });
    expect(docOf(id).raw).toBe("<p>x</p>");
  });

  it("Edit > Find brings the source back to search it", () => {
    open();
    send("spark:edit:find");
    expect(document.querySelector(".html-preview__code")!.hasAttribute("hidden")).toBe(false);
    expect(document.querySelector(".find")).not.toBeNull();
  });
});

const frame = () => document.querySelector("iframe")!.getAttribute("srcdoc") ?? "";
const bar = () => document.querySelector("[role=toolbar]")!;

it("shows the pictures beside the page, and reads each once until Reload", async () => {
  mount(<HtmlPreview docId={openDoc({ name: "p.html", path: "/site/p.html", raw: `<p>x</p><img src="./a.png">`, mode: "html" })} />);
  await waitFor(() => expect(frame()).toContain("data:image/png;base64,cGlj"));
  expect(host.picture.mock.calls).toEqual([["/site/a.png"]]);
  act(() => cmView().dispatch({ changes: { from: 4, insert: "y" } }));
  await waitFor(() => expect(frame()).toContain("<p>xy</p>"));
  expect(frame()).toContain("data:image/png;base64,cGlj");
  expect(host.picture).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() => expect(host.picture).toHaveBeenCalledTimes(2));
});

it("is not put back to an older text by a file that was slow to read", async () => {
  let arrive = (_css: string) => {};
  host.read.mockImplementationOnce(() => new Promise((r) => { arrive = r; }));
  mount(<HtmlPreview docId={openDoc({ name: "p.html", path: "/site/p.html", raw: `<link rel="stylesheet" href="a.css"><p>old</p>`, mode: "html" })} />);
  await waitFor(() => expect(host.read).toHaveBeenCalled());
  act(() => cmView().dispatch({ changes: { from: 0, to: cmView().state.doc.length, insert: "<p>new</p>" } }));
  await waitFor(() => expect(frame()).toContain("<p>new</p>"));
  await act(async () => { arrive("p{}"); });
  expect(frame()).toContain("<p>new</p>");
});

it("zooms, and goes back to 100% from the percentage", () => {
  mount(<HtmlPreview docId={openDoc({ name: "p.html", path: "/site/p.html", raw: "<p>x</p>", mode: "html" })} />);
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  fireEvent.click(screen.getByRole("button", { name: "110%" }));
  expect(bar().textContent).toBe("ReloadHide codeDesktopMobile100%");
  expect(document.querySelector(".html-preview")!.textContent).not.toMatch(/bridge|\/site/);
});

it("comes back from another tab as it was left", () => {
  const id = openDoc({ name: "p.html", raw: "<p>one</p>\n<p>two</p>", mode: "html" });
  const view = mount(<HtmlPreview docId={id} />);
  act(() => cmView().dispatch({ selection: { anchor: 14 } }));
  fireEvent.click(screen.getByRole("button", { name: "Mobile" }));
  fireEvent.click(screen.getByTitle("Zoom in"));
  fireEvent.click(screen.getByRole("button", { name: "Hide code" }));
  view.unmount();
  mount(<HtmlPreview docId={id} />);
  expect(screen.getByRole("button", { name: "Mobile" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTitle("Back to 100%").textContent).toBe("110%");
  expect(screen.getByRole("button", { name: "Show code" })).toBeTruthy();
  expect(cmView().state.selection.main.head).toBe(14);
});
