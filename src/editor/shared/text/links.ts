/* ============================================================
   sparkBook · src/editor/shared/text/links.ts

   What a link in a document points at. Documents are untrusted text,
   so only the kinds listed in `LinkTarget` lead anywhere.
   ============================================================ */

export type LinkTarget =
  | { kind: "web"; url: string }
  | { kind: "mail"; url: string }
  /** A file, as the link spells it: relative, or absolute from "/". */
  | { kind: "file"; path: string }
  | { kind: "heading"; slug: string }
  | { kind: "none" };

export function linkTarget(href: string): LinkTarget {
  if (/^https?:\/\//i.test(href)) return { kind: "web", url: href };
  if (href.startsWith("//")) return { kind: "web", url: `https:${href}` };
  if (/^mailto:/i.test(href)) return { kind: "mail", url: href };
  if (href.startsWith("#")) return { kind: "heading", slug: decode(href.slice(1)) };
  // Anything else before a colon is a scheme, however it is disguised.
  if (/^[^/?#]*:/.test(href)) return { kind: "none" };
  const path = decode(href.replace(/[?#].*$/s, ""));
  return path ? { kind: "file", path } : { kind: "none" };
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // a stray "%" in a file name
  }
}

/** The absolute path `link` names in the document at `docPath`, spelled
    the way the host spells paths so an open file is recognised. */
export function resolveFrom(docPath: string, link: string): string {
  const windows = /^([a-z]:|\\\\)/i.test(docPath);
  const slashes = windows ? /[\\/]/ : /\//;
  const folder = docPath.split(slashes).slice(0, -1);
  const out = link.startsWith("/") ? folder.slice(0, 1) : folder;
  for (const part of link.split(slashes)) {
    if (part === "..") out.splice(Math.max(1, out.length - 1));
    else if (part && part !== ".") out.push(part);
  }
  return out.join(windows && docPath.includes("\\") ? "\\" : "/");
}
