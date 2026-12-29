/* sparkBook — where the keyboard goes when a dialog closes

   Radix hands focus back to the dialog's Trigger. None of our dialogs has
   one, they are opened by commands and shortcuts, so closing any of them
   left focus on the page body and the next key went nowhere. */
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { Dialog } from "./Dialog";

afterEach(cleanup);

type Which = "first" | "second" | null;

/** An editor, a menu that disappears when its item is used, and two dialogs. */
function Shell() {
  const [open, setOpen] = useState<Which>(null);
  const [menu, setMenu] = useState(true);
  const [tab, setTab] = useState(true);
  return (
    <>
      <button aria-label="terminal" onKeyDown={(e) => e.key === "F1" && setOpen("first")} />
      {tab && <textarea aria-label="editor" onKeyDown={(e) => e.key === "F1" && setOpen("first")} />}
      <input aria-label="find" />
      {menu && (
        <div role="menu">
          <button role="menuitem" onClick={() => { setOpen("first"); setMenu(false); }}>Save As</button>
        </div>
      )}
      <Dialog open={open === "first"} onOpenChange={(o) => setOpen(o ? "first" : null)} title="First">
        <input aria-label="name" autoFocus />
        <button onClick={() => setOpen("second")}>Next</button>
        <button onClick={() => { setTab(false); setOpen(null); }}>Close tab</button>
      </Dialog>
      <Dialog open={open === "second"} onOpenChange={(o) => setOpen(o ? "second" : null)} title="Second">
        <input aria-label="other" autoFocus />
      </Dialog>
    </>
  );
}

const editor = () => screen.getByLabelText("editor");
const press = (el: Element, key: string) => fireEvent.keyDown(el, { key });

async function openFrom(el: HTMLElement) {
  act(() => el.focus());
  press(el, "F1");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("name")));
}

/** Wait for every dialog to have played its exit and gone. */
const gone = () => waitFor(() => expect(document.querySelector(".dialog")).toBeNull());
/** Radix settles focus a tick after the content unmounts. */
const settled = async () => {
  await gone();
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
};

describe("closing a dialog", () => {
  it("returns the keyboard to where it was", async () => {
    render(<Shell />);
    await openFrom(editor());
    press(document.activeElement!, "Escape");
    await settled();
    expect(document.activeElement).toBe(editor());
  });

  it("leaves focus alone when something took it on purpose", async () => {
    render(<Shell />);
    await openFrom(editor());
    press(document.activeElement!, "Escape");
    act(() => screen.getByLabelText("find").focus());
    await settled();
    expect(document.activeElement).toBe(screen.getByLabelText("find"));
  });

  it("looks past the dialog it was opened from, which has closed too", async () => {
    render(<Shell />);
    await openFrom(editor());
    fireEvent.click(screen.getByText("Next"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("other")));
    press(document.activeElement!, "Escape");
    await settled();
    expect(document.activeElement).toBe(editor());
  });

  it("looks past the menu it was opened from", async () => {
    render(<Shell />);
    act(() => editor().focus());
    const item = screen.getByText("Save As");
    act(() => item.focus());
    fireEvent.click(item);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("name")));
    press(document.activeElement!, "Escape");
    await settled();
    expect(document.activeElement).toBe(editor());
  });

  it("puts the selected words back with it in a text editor", async () => {
    // The browser starts at the top of a text that is focused again, and
    // the editor took that for a new selection when it heard of it first.
    render(<Shell />);
    const text = screen.getByLabelText("terminal").parentElement!.appendChild(document.createElement("div"));
    const view = new EditorView({ doc: "# One\n\nsome words here", selection: { anchor: 7, head: 11 }, parent: text });
    act(() => view.focus());
    const item = screen.getByText("Save As");
    act(() => item.focus());
    fireEvent.click(item);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("name")));
    let words = "";
    view.contentDOM.addEventListener("focus", () => queueMicrotask(() => { words = String(getSelection()); }));
    press(document.activeElement!, "Escape");
    await settled();
    expect(document.activeElement).toBe(view.contentDOM);
    expect(words).toBe("some");
    view.destroy();
  });

  it("does not guess when the place it came from is gone", async () => {
    // Typing meant for a closed tab must not land in the shell the user
    // had been in before it.
    render(<Shell />);
    act(() => screen.getByLabelText("terminal").focus());
    await openFrom(editor());
    fireEvent.click(screen.getByText("Close tab"));
    await settled();
    expect(document.activeElement).toBe(document.body);
  });
});
