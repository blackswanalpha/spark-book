/* ============================================================
   sparkBook · src/editor/shared/text/followLink.ts

   Clicks on links in rendered documents. The webview is the whole
   app, so a link that navigates it takes every unsaved tab with it.
   Clicks are caught here and go to the browser, to a tab, or to a
   heading.
   ============================================================ */
import { isTauri, openUrl } from "@bridge/commands";
import { openPath } from "@shell/openDocument";
import { describeError } from "@store/explorer";
import { linkTarget, resolveFrom } from "./links";
import { toast } from "./toast";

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

async function openOutside(url: string): Promise<void> {
  // Not openWithOS: on Windows that goes through `cmd /C start`, which
  // runs whatever follows an "&" in the address.
  if (isTauri) await openUrl(url);
  else window.open(url, "_blank", "noopener");
}

/** Puts `heading` at the top of `pane`. The height of a block that has not
    been in view is a guess, and it is put right a few frames after the
    block comes into view. So the heading is followed until it has held
    still for a while. */
function scrollToHeading(pane: Element, heading: Element, still = 0): void {
  const was = pane.scrollTop;
  pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  const next = pane.scrollTop === was ? still + 1 : 0;
  if (next < 6) requestAnimationFrame(() => scrollToHeading(pane, heading, next));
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
  const failed = (err: unknown) => toast("error", "Could not open link", describeError(err));
  if (target.kind === "web" || target.kind === "mail") {
    void openOutside(target.url).catch(failed);
  } else if (target.kind === "heading") {
    const heading = findHeading(pane, target.slug);
    if (heading) scrollToHeading(pane, heading);
  } else if (target.kind === "file") {
    if (docPath) void openPath(resolveFrom(docPath, target.path)).catch(failed);
    else toast("error", "Could not open link", "Save this document first. Its links are relative to its folder.");
  }
}
