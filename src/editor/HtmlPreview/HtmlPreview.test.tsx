import { describe, it, expect, beforeEach } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { cmView, docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { HtmlPreview } from "./index";

beforeEach(resetDocs);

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
    expect(document.querySelector(".cm-search")).not.toBeNull();
  });
});
