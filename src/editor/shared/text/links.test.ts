import { describe, it, expect } from "vitest";
import { resolveFrom } from "./links";

describe("resolveFrom", () => {
  it.each([
    ["/proj/docs/a.md", "../b.css", "/proj/b.css"],
    ["/proj/docs/a.md", "../../../../b.css", "/b.css"],
    ["/proj/docs/a.md", "/b.css", "/b.css"],
    ["C:\\proj\\docs\\a.md", "../b.css", "C:\\proj\\b.css"],
    ["C:\\proj\\a.md", "../../../b.css", "C:\\b.css"],
    ["C:\\proj\\a.md", "/b.css", "C:\\b.css"],
    ["C:/proj/docs/a.md", "../b.css", "C:/proj/b.css"],
    ["C:/proj/a.md", "D:/other/b.css", "D:/other/b.css"],
    ["\\\\srv\\share\\docs\\a.md", "../b.css", "\\\\srv\\share\\b.css"],
    ["\\\\srv\\share\\docs\\a.md", "../../../../b.css", "\\\\srv\\share\\b.css"],
    ["\\\\srv\\share\\docs\\a.md", "/b.css", "\\\\srv\\share\\b.css"],
    ["//srv/share/docs/a.md", "../../b.css", "//srv/share/b.css"],
  ])("from %s, %s is %s", (from, link, to) => {
    expect(resolveFrom(from, link)).toBe(to);
  });
});
