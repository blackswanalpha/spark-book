import { it, expect, beforeEach } from "vitest";
import { mount, openDoc, resetDocs } from "@editor/shared/text/testing";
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
