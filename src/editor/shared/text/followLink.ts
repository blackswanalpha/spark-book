/* ============================================================
   sparkBook · src/editor/shared/text/followLink.ts

   Clicks on links in rendered documents. The webview is the whole
   app, so a link that navigates it takes every unsaved tab with it.
   Clicks are caught here and go to the browser, to a tab, or to a
   heading.
   ============================================================ */
import { isTauri, openUrl, openWithOS } from "@bridge/commands";
import { openPath } from "@shell/openDocument";
import { describeError } from "@store/explorer";
import { linkTarget, resolveFrom } from "./links";

/** The id GitHub gives a heading, which is what `#links` are written for. */
function slugOf(heading: Element): string {
  return (heading.textContent ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function findHeading(pane: Element, slug: string): Element | undefined {
  const seen = new Map<string, number>();
  return [...pane.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((heading) => {
    const base = slugOf(heading);
    const repeats = seen.get(base) ?? 0;
    seen.set(base, repeats + 1);
    return (repeats ? `${base}-${repeats}` : base) === slug.toLowerCase();
  });
}

function fail(title: string, body: string): void {
  window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title, body } }));
}

async function openOutside(target: { kind: "web" | "mail"; url: string }): Promise<void> {
  if (!isTauri) {
    window.open(target.url, "_blank", "noopener");
  } else if (target.kind === "web") {
    // Not openWithOS: on Windows that goes through `cmd /C start`, which
    // runs whatever follows an "&" in the address.
    await openUrl(target.url);
  } else if (/[&|<>^"]/.test(target.url)) {
    throw new Error("The address has characters that are not safe to pass on.");
  } else {
    await openWithOS(target.url);
  }
}

/**
 * Click handler (`click` and `auxclick`) for the element that scrolls a
 * rendered document. Enter on a focused link arrives as a click too.
 */
export function followLink(
  event: Pick<MouseEvent, "target" | "button" | "preventDefault"> & { currentTarget: Element },
  docPath: string | null,
): void {
  const link = (event.target as Element).closest("a[href]");
  if (!link || event.button === 2) return;
  event.preventDefault();
  const pane = event.currentTarget;
  const target = linkTarget(link.getAttribute("href") ?? "");
  const failed = (err: unknown) => fail("Could not open link", describeError(err));
  if (target.kind === "web" || target.kind === "mail") {
    void openOutside(target).catch(failed);
  } else if (target.kind === "heading") {
    const heading = findHeading(pane, target.slug);
    if (heading) pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  } else if (target.kind === "file") {
    if (docPath) void openPath(resolveFrom(docPath, target.path)).catch(failed);
    else fail("Could not open link", "Save this document first. Its links are relative to its folder.");
  }
}
