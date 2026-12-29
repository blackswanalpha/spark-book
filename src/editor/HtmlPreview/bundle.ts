/* ============================================================
   sparkBook · src/editor/HtmlPreview/bundle.ts
   No-server HTML bundler.  Rewrites a raw HTML document so
   that local assets (CSS, JS, images) are inlined via the
   Tauri bridge instead of via HTTP.  The result can be fed
   directly to an <iframe srcdoc> without needing any
   localhost server.

   Supported rewrites:
    • <link rel="stylesheet" href="…"> → <style>…</style>
    • @import and url(…) in styles    → data: URI, found from the
      stylesheet that names them
    • <script src="…">                → data: URI, so that defer,
      async and the order of the scripts stay as written
    • <img src="…" srcset="…">        → data: URI (via base64)
    • <link rel="icon" href="…">      → left as-is (optional)
   External URLs (http://, https://, data:, blob:, //) are
   left untouched.  Relative paths are resolved against the
   HTML file's parent directory (docPath).
   ============================================================ */
import { readFile, readFileBase64 } from "@bridge/commands";
import { linkTarget, resolveFrom } from "@editor/shared/text/links";
import { toEditorText } from "@editor/shared/text/lineEndings";
import { bytesToBase64, dataUri } from "@lib/binary";

/* Map extension → MIME for data URIs */
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};

/** The file `href` names in the page at `docPath`, or null for an address
    that is not a file's. */
function localFile(docPath: string | null, href: string): string | null {
  const link = href.trim();
  const target = linkTarget(link);
  // A Windows path looks like an address whose scheme is one letter.
  const path = target.kind === "file" ? target.path : /^[a-z]:[\\/]/i.test(link) ? link : null;
  return path && resolveFrom(docPath ?? "/", path);
}

/* Attempt to guess MIME from extension */
function mimeFor(path: string): string | undefined {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext];
}

const textUri = (text: string, mime: string) => dataUri(bytesToBase64(new TextEncoder().encode(text)), mime);

/** A comment, an @import with its conditions, or a url(). */
const IN_CSS = new RegExp([
  String.raw`\/\*[\s\S]*?\*\/`,
  String.raw`@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^"'()\s;]+))(?:\s*\))?([^;]*);`,
  String.raw`url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)`,
].join("|"), "gi");

/** `text` with what `replace` gives for each match of `find`. */
async function replaceAll(text: string, find: RegExp, replace: (m: RegExpMatchArray) => Promise<string>): Promise<string> {
  let out = "";
  let from = 0;
  for (const m of text.matchAll(find)) {
    out += text.slice(from, m.index) + await replace(m);
    from = m.index! + m[0].length;
  }
  return out + text.slice(from);
}

/**
 * The page with its local files inside it. The frame has no address of its
 * own to load them from. `pictures` keeps those already read, by path, for
 * the next call: a page is bundled again at every pause in the typing.
 * `lead` is markup for the start of its head.
 */
export async function bundleHtml(
  raw: string,
  docPath: string | null,
  pictures = new Map<string, Promise<string>>(),
  lead = "",
): Promise<{ html: string; warnings: string[] }> {
  const warnings: string[] = [];
  if (!raw.trim()) return { html: raw, warnings };

  /** The picture or font at `href` as a data URI, or `href` as it is. */
  const inline = async (href: string, from: string | null, what = "File"): Promise<string> => {
    const abs = localFile(from, href);
    if (!abs) return href;
    const mime = mimeFor(abs);
    if (!mime) return href;
    const reading = pictures.get(abs) ?? readFileBase64(abs);
    pictures.set(abs, reading);
    try {
      return dataUri(await reading, mime) + (/#.*$/s.exec(href)?.[0] ?? "");
    } catch {
      pictures.delete(abs);
      warnings.push(`${what} not found: ${href}`);
      return href;
    }
  };
  /** The styles in the file `from`, with the files they name in them.
      `within` are the stylesheets that led here: two can import each other. */
  const inlineCss = (css: string, from: string | null, within: string[] = []): Promise<string> => (
    replaceAll(css, IN_CSS, async (m) => {
      const picture = m[5] ?? m[6] ?? m[7];
      if (picture) return `url("${await inline(picture, from)}")`;
      const href = m[1] ?? m[2] ?? m[3];
      const abs = href ? localFile(from, href) : null;
      if (!abs) return m[0];
      if (within.includes(abs)) return "";
      try {
        const sheet = await inlineCss(await readFile(abs), abs, [...within, abs]);
        return `@import url("${textUri(sheet, "text/css;charset=utf-8")}")${m[4]};`;
      } catch {
        warnings.push(`@import not found: ${href}`);
        return m[0];
      }
    })
  );

  const parser = new DOMParser();
  const doc = parser.parseFromString(toEditorText(raw), "text/html");

  // What the page's own styles name is beside the page.
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    style.textContent = await inlineCss(style.textContent ?? "", docPath);
  }
  for (const el of Array.from(doc.querySelectorAll("[style*='url(']"))) {
    el.setAttribute("style", await inlineCss(el.getAttribute("style") ?? "", docPath));
  }

  // Inline stylesheets
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]'));
  for (const link of links) {
    const href = link.getAttribute("href") ?? "";
    const abs = localFile(docPath, href);
    if (!abs) continue;
    try {
      const css = await inlineCss(await readFile(abs), abs, [abs]);
      const style = doc.createElement("style");
      // Preserve media attribute
      const media = link.getAttribute("media");
      if (media) style.setAttribute("media", media);
      style.setAttribute("data-bundled-from", href);
      style.textContent = `/* bundled: ${href} → ${abs} */\n${css}`;
      link.replaceWith(style);
    } catch (e: any) {
      warnings.push(`CSS not found: ${href} (${e?.kind ?? e?.message ?? String(e)})`);
    }
  }

  // Inline scripts with src
  const scripts = Array.from(doc.querySelectorAll<HTMLScriptElement>("script[src]"));
  for (const scr of scripts) {
    const src = scr.getAttribute("src") ?? "";
    const abs = localFile(docPath, src);
    if (!abs) continue;
    try {
      const js = await readFile(abs);
      scr.setAttribute("src", textUri(js, "text/javascript;charset=utf-8"));
      scr.setAttribute("data-bundled-from", src);
    } catch (e: any) {
      warnings.push(`JS not found: ${src}`);
    }
  }

  for (const img of Array.from(doc.querySelectorAll<HTMLImageElement>("img[src]"))) {
    const src = img.getAttribute("src") ?? "";
    const uri = await inline(src, docPath, "Image");
    if (uri === src) continue;
    img.setAttribute("src", uri);
    img.setAttribute("data-bundled-from", src);
  }
  for (const el of Array.from(doc.querySelectorAll("[srcset]"))) {
    el.setAttribute("srcset", await replaceAll(
      // A comma ends an address only after its size, or before a space.
      el.getAttribute("srcset") ?? "", /([^\s,]\S*?)(\s+[\d.]+[wxh]\s*(?:,|$)|,(?=\s|$)|\s*$)/g,
      async ([, src, end]) => await inline(src, docPath, "Image") + end,
    ));
  }

  // The parser gives every page a head. With an address of its own, "#end" is
  // a place in the page. Without one it is a page of the app, and so is
  // "other.html", which this makes a link to nowhere.
  doc.head.insertAdjacentHTML("afterbegin", (doc.querySelector("base[href]") ? "" : '<base href="about:srcdoc">') + lead);

  const html = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;

  return { html, warnings };
}
