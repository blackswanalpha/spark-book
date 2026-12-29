/* The rich surface as a view on the document in the store. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useDocs } from "@store/documents";
import { docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";

vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async () => ({ id: "x", mode: "markdown" })) }));
// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));
import { openPath } from "@shell/openDocument";
import { RichEditor } from "./index";

beforeEach(resetDocs);

const surface = () => document.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!;
const editor = () => surface().editor;
const type = (text: string) => act(() => { editor().chain().insertContentAt(editor().state.doc.content.size - 1, text).run(); });
const show = (name: string, raw: string) => {
  const id = openDoc({ name, path: `/proj/${name}`, raw, mode: "rich" });
  mount(<RichEditor docId={id} />);
  return id;
};
const PAGE = `<!doctype html>\n<html><head><title>T</title><style>p{color:red}</style></head>\n<body><p class="lead">Hello</p></body></html>\n`;

describe("an HTML file", () => {
  it("rich text would strip is shown read-only", () => {
    const id = show("page.html", PAGE);
    expect(surface().textContent).toContain("Hello");
    expect(surface().getAttribute("contenteditable")).toBe("false");
    type("!");
    expect(docOf(id)).toMatchObject({ raw: PAGE, dirty: false });
    fireEvent.click(screen.getByRole("button", { name: /switch to html/i }));
    expect(docOf(id).mode).toBe("html");
  });

  it("that starts with text is shown, not blanked", () => {
    const id = show("note.html", "Hello <b>there</b>");
    expect(surface().textContent).toBe("Hello there");
    type("!");
    expect(docOf(id).raw).toBe("<p>Hello <strong>there!</strong></p>");
  });
});

it("an edit leaves the links around it as their author wrote them", () => {
  const links = '<a href="x.html">x</a> <a rel="nofollow" target="_self" href="y.html">y</a>';
  const id = show("note.html", `<p>${links} z</p>`);
  type("!");
  const after = new DOMParser().parseFromString(docOf(id).raw, "text/html");
  const attributes = [...after.querySelectorAll("a")].map((a) => Object.fromEntries([...a.attributes].map((t) => [t.name, t.value])));
  expect(attributes).toEqual([{ href: "x.html" }, { href: "y.html", rel: "nofollow", target: "_self" }]);
});

describe("changes made in the store", () => {
  it("reach the screen, and the next keystroke keeps them", () => {
    const id = show("a.md", "one\n");
    type(" two");
    expect(docOf(id).raw).toBe("one two\n");
    act(() => useDocs.getState().undo(id));
    expect(surface().textContent).toBe("one");
    type("!");
    expect(docOf(id).raw).toBe("one!\n");
  });

  it("do not count as edits, and are judged afresh", () => {
    const id = show("a.md", "one\n");
    act(() => {
      useDocs.getState().setRaw(id, "See https://e.x and\n\n![alt](a.png)\n");
      useDocs.getState().markClean(id);
    });
    expect(docOf(id)).toMatchObject({ raw: "See https://e.x and\n\n![alt](a.png)\n", dirty: false });
    expect(surface().getAttribute("contenteditable")).toBe("false");
    act(() => useDocs.getState().setRaw(id, "back\n"));
    expect(surface().getAttribute("contenteditable")).toBe("true");
    type("!");
    expect(docOf(id).raw).toBe("back!\n");
  });

  it("leave the caret where it was", () => {
    const id = show("a.md", "one two three\n");
    act(() => { editor().commands.setTextSelection(4); });
    act(() => useDocs.getState().setRaw(id, "one two\n"));
    expect(editor().state.selection.from).toBe(4);
  });
});

it("has the caret in its place as soon as the page is given the focus", () => {
  show("a.md", "one\n\ntwo\n");
  act(() => { editor().commands.setTextSelection(8); });
  // Read during the event. A browser leaves a caret that is in the page by
  // then alone, and jsdom moves it all the same.
  let caret: unknown;
  surface().addEventListener("focus", () => { caret = [getSelection()!.anchorNode?.textContent, getSelection()!.anchorOffset]; });
  surface().focus();
  expect(caret).toEqual(["two", 2]);
});

it("an edit keeps the file's line endings", () => {
  const id = show("a.md", "one\r\n\r\ntwo\r\n");
  type("!");
  expect(docOf(id).raw).toBe("one\r\n\r\ntwo!\r\n");
});

it("an edit in a file of mixed line endings keeps those around it", () => {
  const id = show("a.md", "one\r\n\r\ntwo\n\nthree\r\n");
  act(() => { editor().chain().insertContentAt(4, "!").run(); });
  expect(docOf(id).raw).toBe("one!\r\n\r\ntwo\n\nthree\r\n");
  type("!");
  expect(docOf(id).raw).toBe("one!\r\n\r\ntwo\n\nthree!\r\n");
});

describe("undo after the surface has been away", () => {
  it("still undoes, including a step the file's text does not show", () => {
    const id = show("a.md", "one\n");
    type("!");
    act(() => { editor().chain().focus("end").splitBlock().run(); });
    expect(surface().querySelectorAll("p")).toHaveLength(2);
    cleanup();
    mount(<RichEditor docId={id} />);
    act(() => { editor().commands.undo(); });
    expect(surface().querySelectorAll("p")).toHaveLength(1);
    act(() => { editor().commands.undo(); });
    expect(docOf(id).raw).toBe("one\n");
  });

  /** Another program rewrites the file while the tab is in the background. */
  const changeOnDisk = (id: string, raw: string) => {
    cleanup();
    useDocs.getState().setRaw(id, raw);
    useDocs.getState().markClean(id);
    mount(<RichEditor docId={id} />);
  };

  it("goes back past a change that came from the disk meanwhile", () => {
    const id = show("a.md", "one\n");
    type("!");
    changeOnDisk(id, "two\n");
    expect(surface().textContent).toBe("two");
    expect(docOf(id)).toMatchObject({ raw: "two\n", dirty: false });
    act(() => { editor().commands.undo(); });
    expect(docOf(id)).toMatchObject({ raw: "one!\n", dirty: true });
    act(() => { editor().commands.undo(); });
    expect(docOf(id).raw).toBe("one\n");
  });

  it.each([
    ["on screen", (id: string, raw: string) => act(() => useDocs.getState().setRaw(id, raw))],
    ["away", changeOnDisk],
  ])("never writes what rich text made of a file it could not hold, changed while %s", (_when, change) => {
    const id = show("a.md", "before ![alt](a.png)\n");
    change(id, "now plain\n");
    expect(surface().getAttribute("contenteditable")).toBe("true");
    act(() => { editor().commands.undo(); });
    expect(docOf(id).raw).toBe("now plain\n");
    type("!");
    expect(docOf(id).raw).toBe("now plain!\n");
  });

  it("lets go of the editor once the document is closed", () => {
    const id = show("a.md", "one\n");
    const first = editor();
    act(() => useDocs.getState().close(id));
    expect(first.isDestroyed).toBe(false); // still on screen, leaving
    cleanup();
    expect(first.isDestroyed).toBe(true);

    const other = show("b.md", "one\n");
    const second = editor();
    cleanup();
    expect(second.isDestroyed).toBe(false);
    useDocs.getState().close(other);
    expect(second.isDestroyed).toBe(true);
  });
});

it("Remove link removes the link", () => {
  const id = show("a.md", "[text](https://e.x)\n");
  act(() => { editor().chain().setTextSelection(2).run(); });
  act(() => { window.dispatchEvent(new CustomEvent("spark:rich:format:link")); });
  expect(screen.getByPlaceholderText<HTMLInputElement>("https://…").value).toBe("https://e.x");
  fireEvent.click(screen.getByTitle("Remove link"));
  expect(docOf(id).raw).toBe("text\n");
});

it("a link in a read-only view opens its file instead of navigating the app", () => {
  show("page.html", `<div><p><a href="other.md">x</a></p></div>`);
  expect(fireEvent.click(surface().querySelector("a")!)).toBe(false);
  expect(openPath).toHaveBeenCalledWith("/proj/other.md");
});

describe("the file around the text", () => {
  it.each([
    ["no final newline", "a.md", "# T\n\none", "# T\n\none!"],
    ["several final newlines", "a.md", "one\n\n\n", "one!\n\n\n"],
    ["a byte order mark", "a.md", "\uFEFF# T\r\n\r\none\r\n", "\uFEFF# T\r\n\r\none!\r\n"],
    ["a final newline in HTML", "a.html", "<p>one</p>\n", "<p>one!</p>\n"],
    ["nothing at all", "a.md", "", "!\n"],
  ])("with %s keeps it", (_what, name, before, after) => {
    const id = show(name, before);
    type("!");
    expect(docOf(id).raw).toBe(after);
  });

  it("is front matter even behind a byte order mark", () => {
    show("a.md", "\uFEFF---\ntitle: x\n---\n\nbody\n");
    expect(surface().getAttribute("contenteditable")).toBe("false");
  });
});

describe("Edit > Undo and Redo", () => {
  const menu = (what: "undo" | "redo", docId: string) => {
    let free = true;
    act(() => { free = window.dispatchEvent(new CustomEvent(`spark:surface:${what}`, { detail: { docId }, cancelable: true })); });
    return !free;
  };

  it("walk the editor's own history, back to the file as it was", () => {
    const raw = "* star\n* bullets\n\nTitle\n=====\n\none\n";
    const id = show("a.md", raw);
    type("!");
    expect(docOf(id)).toMatchObject({ raw: "- star\n- bullets\n\n# Title\n\none!\n", dirty: true });
    expect(menu("undo", id)).toBe(true);
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
    expect(menu("undo", id)).toBe(true);
    expect(docOf(id).raw).toBe(raw);
    menu("redo", id);
    expect(docOf(id).raw).toContain("one!");
  });

  it("are left to the store where the view is read-only", () => {
    expect(menu("undo", show("page.html", PAGE))).toBe(false);
  });
});

describe("the slash menu", () => {
  const key = (name: string) => act(() => { fireEvent.keyDown(surface(), { key: name }); });
  const typed = (text: string) => {
    act(() => { editor().commands.insertContent(text); });
    fireEvent.input(surface());
  };
  const list = () => screen.queryByRole("listbox", { name: "Block type" });

  it("opens for a lone slash and turns the line into the chosen block", () => {
    const id = show("a.md", "");
    act(() => { editor().view.coordsAtPos = () => ({ left: 0, right: 0, top: 0, bottom: 0 }); });
    typed("/");
    expect(list()).not.toBeNull();
    key("Enter");
    expect(editor().isActive("heading", { level: 1 })).toBe(true);
    expect(docOf(id).raw).not.toContain("/");
  });

  it("lets go of a line that goes on, such as a path", () => {
    const id = show("a.md", "");
    act(() => { editor().view.coordsAtPos = () => ({ left: 0, right: 0, top: 0, bottom: 0 }); });
    typed("/");
    typed("usr/bin");
    expect(list()).toBeNull();
    key("Enter");
    expect(docOf(id).raw).toBe("/usr/bin\n");
  });
});

describe("a picture", () => {
  const toasts = vi.fn();
  window.addEventListener("spark:toast:info", (e) => toasts((e as CustomEvent).detail));
  const bring = (kind: "paste" | "drop", text = "") => {
    const data = { getData: (type: string) => (type === "text/plain" ? text : ""), files: [new File(["x"], "a.png", { type: "image/png" })], types: ["Files"] };
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.assign(event, kind === "paste" ? { clipboardData: data } : { dataTransfer: data, clientX: 0, clientY: 0 });
    act(() => { surface().dispatchEvent(event); });
    return event;
  };
  beforeEach(() => toasts.mockClear());

  it.each(["paste", "drop"] as const)("says why it is not taken, on %s", (kind) => {
    const id = show("a.md", "one\n");
    expect(bring(kind).defaultPrevented).toBe(true);
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/pictures/i) }));
    expect(docOf(id)).toMatchObject({ raw: "one\n", dirty: false });
  });

  it("is ignored when the text it was made from comes along", () => {
    show("a.md", "one\n");
    bring("paste", "words");
    expect(toasts).not.toHaveBeenCalled();
  });
});

it("a file too large to edit here says so at once, and is left alone", () => {
  const raw = "Some *text*.\n\n".repeat(160_000);
  const id = show("big.md", raw);
  expect(screen.getByRole("status").textContent).toMatch(/too large/);
  expect(surface()).toBeNull();
  act(() => { window.dispatchEvent(new CustomEvent("spark:rich:format:bold")); });
  expect(docOf(id)).toMatchObject({ raw, dirty: false });
  fireEvent.click(screen.getByRole("button", { name: /switch to markdown/i }));
  expect(docOf(id).mode).toBe("markdown");
});

const say = (event: string) => act(() => { window.dispatchEvent(new CustomEvent(event)); });

it("a format command leaves a read-only page as it is", () => {
  show("a.md", "Title\n\n![alt](a.png)\n");
  const before = surface().innerHTML;
  for (const kind of ["bold", "italic", "inlineCode", "link", "headingDemote", "headingPromote", "listBullet", "listNumber", "quote"]) {
    say("spark:selection:selectAll");
    say(`spark:rich:format:${kind}`);
  }
  expect(surface().innerHTML).toBe(before);
  expect(document.querySelector(".rich-linkpop")).toBeNull();
});

/** What a browser does with a key: it changes the page, and the editor reads
    that back. */
const typeInto = async (text: Text, more: string) => {
  await act(async () => { text.data += more; await new Promise((done) => setTimeout(done, 30)); });
};

it("typing in a paragraph that is wrapped leaves the ends of its lines alone", async () => {
  const id = show("a.md", "line one\nline *two*\nline three\n\n- a\n  b\n");
  await typeInto(surface().querySelector("p")!.lastChild as Text, "!");
  expect(docOf(id).raw).toBe("line one\nline *two*\nline three!\n\n- a\n  b\n");
  await typeInto(surface().querySelector("li p")!.lastChild as Text, "!");
  expect(docOf(id).raw).toBe("line one\nline *two*\nline three!\n\n- a\n  b!\n");
});

it("a wrapped paragraph that is copied and pasted keeps its lines, and one from another page is joined", () => {
  const id = show("a.md", "one\ntwo\n");
  act(() => { editor().commands.selectAll(); });
  const { dom } = editor().view.serializeForClipboard(editor().state.selection.content());
  act(() => { editor().commands.focus("end"); editor().commands.splitBlock(); });
  const paste = (html: string) => act(() => { editor().view.pasteHTML(html, new Event("paste") as ClipboardEvent); });
  paste(dom.innerHTML);
  expect(docOf(id).raw).toBe("one\ntwo\n\none\ntwo\n");
  act(() => { editor().commands.focus("end"); editor().commands.splitBlock(); });
  paste("<p>three\n   four</p>");
  expect(docOf(id).raw).toBe("one\ntwo\n\none\ntwo\n\nthree four\n");
});

describe("a paragraph wrapped over lines", () => {
  const after = (raw: string, at: number, run: (e: Editor) => void) => {
    cleanup(); resetDocs();
    const id = show("a.md", raw);
    act(() => { editor().commands.setTextSelection(at); });
    act(() => { run(editor()); });
    return docOf(id).raw;
  };
  const heading = (e: Editor) => { e.commands.toggleHeading({ level: 2 }); };

  it("is a heading on one line, and itself again after", () => {
    expect(after("one\n**two\nthree**\n", 3, heading)).toBe("## one **two three**\n");
    expect(after("one\n**two\nthree**\n", 3, (e) => { heading(e); heading(e); })).toBe("one\n**two\nthree**\n");
    expect(after("one\ntwo\n", 3, (e) => { heading(e); e.commands.undo(); })).toBe("one\ntwo\n");
  });

  it("joins the one above as it is", () => {
    expect(after("first\n\none\ntwo\n", 8, (e) => { e.commands.joinBackward(); })).toBe("firstone\ntwo\n");
  });

  it("keeps the lines that are lines", () => {
    expect(after("one\\\ntwo\n", 3, heading)).toBe("one\\\ntwo\n---\n");
    expect(after("```\none\ntwo\n```\n", 3, (e) => { e.commands.toggleCodeBlock(); })).toBe("one\\\ntwo\n");
    expect(after("one\\\ntwo\n", 3, (e) => { e.commands.toggleCodeBlock(); })).toBe("```\none\ntwo\n```\n");
  });
});

describe("a pasted table", () => {
  const paste = (html: string) => {
    cleanup(); resetDocs();
    const id = show("a.md", "");
    act(() => { editor().view.pasteHTML(html, new Event("paste") as ClipboardEvent); });
    return docOf(id).raw;
  };

  it("of cells becomes a line for each row", () => {
    expect(paste("<table><tr><th>Name</th><th>Age</th></tr>\n<tr><td><p>Ann <b>B</b></p></td><td>\n 41 </td></tr></table>"))
      .toBe("Name | Age\n\nAnn **B** | 41\n");
  });

  it("keeps the words next to a block in its cell, and its caption", () => {
    expect(paste("<table><caption>Staff</caption><tr><td>Name: <div>Ann</div></td><td><div>41</div> years</td></tr></table>"))
      .toBe("Staff\n\nName: Ann | 41 years\n");
    expect(paste("<table><tr><td><p>a</p><div>b</div></td><td>c</td></tr></table>")).toBe("a\n\nb\n\nc\n");
  });

  it("that lays a page out keeps what is in it", () => {
    expect(paste("<table><tr><td>Side</td><td><h2>News</h2><ul><li>one</li></ul></td></tr></table>")).toBe("Side\n\n## News\n\n- one\n");
  });
});

it("text typed after a link is not part of it", () => {
  const id = show("a.md", "see [two](https://a.b)\n");
  act(() => { editor().commands.focus("end"); });
  act(() => { editor().view.dispatch(editor().state.tr.insertText(" more")); });
  expect(docOf(id).raw).toBe("see [two](https://a.b) more\n");
});

it("text typed over a link takes its place", () => {
  const id = show("a.md", "see [two](https://a.b)\n");
  act(() => { editor().commands.setTextSelection({ from: 5, to: 8 }); });
  for (const letter of "new") act(() => { editor().view.dispatch(editor().state.tr.insertText(letter)); });
  expect(docOf(id).raw).toBe("see [new](https://a.b)\n");
});

it("the toolbar shows what the caret is in", () => {
  show("a.md", "# one **two**\n\n- three\n");
  const pressed = () => [...document.querySelectorAll('.rich-toolbar [aria-pressed="true"]')].map((b) => b.getAttribute("aria-label") ?? b.getAttribute("title"));
  act(() => { editor().commands.setTextSelection(7); });
  expect(pressed()).toEqual([expect.stringMatching(/^Heading 1/), expect.stringMatching(/^Bold/)]);
  act(() => { editor().commands.focus("end"); });
  expect(pressed()).toEqual([expect.stringMatching(/^Bulleted list/)]);
});

it("the slash menu closes when the caret leaves the slash", () => {
  show("a.md", "/\n");
  act(() => { editor().commands.focus("end"); });
  // jsdom has no layout to place the menu by.
  editor().view.coordsAtPos = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  act(() => { fireEvent.input(surface()); });
  expect(screen.getByRole("listbox")).toBeTruthy();
  act(() => { editor().commands.setTextSelection(1); });
  expect(screen.queryByRole("listbox")).toBeNull();
});
