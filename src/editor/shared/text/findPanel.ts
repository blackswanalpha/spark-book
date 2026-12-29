/* ============================================================
   sparkBook · src/editor/shared/text/findPanel.ts

   The find and replace panel of every text surface. CodeMirror and the
   rich editor search in their own ways, so the panel only knows what to
   ask for. Plain DOM, because CodeMirror puts it in place itself.
   ============================================================ */
import { isMac } from "@shell/shortcuts";
import "./findPanel.css";

export interface FindQuery {
  search: string;
  replace: string;
  caseSensitive: boolean;
  regexp: boolean;
  wholeWord: boolean;
}

export const NO_QUERY: FindQuery = { search: "", replace: "", caseSensitive: false, regexp: false, wholeWord: false };

/** What a surface can do with a search. One that leaves something out does
    not get the controls for it. */
export interface FindTarget {
  /** Called when anything in the panel changes. */
  find(query: FindQuery): void;
  next(): void;
  previous(): void;
  close(): void;
  replace?(): void;
  replaceAll?(): void;
  selectAll?(): void;
  /** Regular expressions and whole words. */
  patterns?: boolean;
}

export type FindField = "search" | "replace";

export interface FindPanel {
  dom: HTMLElement;
  /** Show a query that did not come from the panel. */
  show(query: FindQuery): void;
  focus(field: FindField): void;
}

/** The find command a key stands for, in the panel and in the text. */
export function findKey(e: KeyboardEvent): "find" | "replace" | "next" | "previous" | "close" | null {
  if (e.isComposing || e.altKey) return null;
  if (e.key === "Escape") return "close";
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key.toLowerCase();
  if (e.key === "F3" || (mod && key === "g")) return e.shiftKey ? "previous" : "next";
  if (!mod || e.shiftKey) return null;
  return key === "f" ? "find" : key === "h" ? "replace" : null;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, attributes: Record<string, string>, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** `name` is what a screen reader says, where the label is short. */
function button(label: Node | string, name: string, title: string, run: () => void): HTMLButtonElement {
  const node = el("button", { type: "button", class: "btn btn--secondary btn--sm", "aria-label": name, title }, label);
  node.addEventListener("click", run);
  return node;
}

/** A line icon in Phosphor's grid, for the panel's own three signs. */
function sign(path: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("find__sign");
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

export function findPanel(target: FindTarget, query: FindQuery): FindPanel {
  const text = (name: FindField, label: string) =>
    // `main-field` is where CodeMirror looks for its find field.
    el("input", { type: "text", name, class: "find__field", "aria-label": label, placeholder: label, ...(name === "search" && { "main-field": "true" }) });
  const search = text("search", "Find");
  const replace = target.replace ? text("replace", "Replace with") : null;

  const options: [keyof FindQuery, string][] = [["caseSensitive", "Match case"]];
  if (target.patterns) options.push(["wholeWord", "Whole word"], ["regexp", "Regex"]);
  const boxes = options.map(([name, label]) => ({ name, label, box: el("input", { type: "checkbox", name }) }));

  let shown = query;
  const show = (q: FindQuery) => {
    shown = q;
    // Setting a field moves its caret to the end.
    if (search.value !== q.search) search.value = q.search;
    if (replace && replace.value !== q.replace) replace.value = q.replace;
    for (const { name, box } of boxes) box.checked = Boolean(q[name]);
  };
  const changed = () => {
    shown = { ...shown, search: search.value, replace: replace?.value ?? shown.replace };
    for (const { name, box } of boxes) Object.assign(shown, { [name]: box.checked });
    target.find(shown);
  };
  // Without anything to find yet, that is what is typed first.
  const focus = (name: FindField) => (name === "replace" && replace && search.value ? replace : search).select();

  const close = el("button", { type: "button", class: "find__close", title: "Close (Escape)", "aria-label": "Close" }, sign("M60 60l136 136M196 60L60 196"));
  close.addEventListener("click", () => target.close());

  const dom = el("div", { class: "find", role: "search" },
    el("div", { class: "find__row" },
      search,
      el("div", { class: "find__buttons" },
        button(sign("M48 160l80-80 80 80"), "Previous", "Previous match (Shift+Enter)", () => target.previous()),
        button(sign("M208 96l-80 80-80-80"), "Next", "Next match (Enter)", () => target.next())),
      el("div", { class: "find__options" },
        ...(target.selectAll ? [button("Select all", "Select all", "Select every match", () => target.selectAll!())] : []),
        ...boxes.map(({ box, label }) => el("label", {}, box, label)))),
    ...(replace ? [el("div", { class: "find__row" },
      replace,
      el("div", { class: "find__buttons" },
        button("Replace", "Replace", "Replace this match and go to the next (Enter)", () => target.replace!()),
        button("All", "Replace all", "Replace every match", () => target.replaceAll!())))] : []),
    close);

  dom.addEventListener("input", changed);
  dom.addEventListener("keydown", (e) => {
    const does = findKey(e);
    const enter = e.key === "Enter" && !e.isComposing;
    if (does === "find" || does === "replace") focus(does === "find" ? "search" : "replace");
    else if (does) target[does]();
    // Past the buttons between them. Shift+Tab goes back through those.
    else if (e.key === "Tab" && !e.shiftKey && e.target === search && replace) replace.select();
    else if (enter && e.target === search) target[e.shiftKey ? "previous" : "next"]();
    else if (enter && e.target === replace) target.replace!();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  show(query);
  return { dom, show, focus };
}
