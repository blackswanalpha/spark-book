/* sparkBook — Quick Open and friends as a user drives them, on the
   in-memory file system the browser build uses */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@bridge/commands", async (importActual) => ({
  ...(await importActual<typeof import("@bridge/commands")>()),
  // `gone.md` was deleted after the project was listed.
  listProjectFiles: vi.fn(() => Promise.resolve({ files: ["app.js", "gone.md"], truncated: false })),
  searchProject: vi.fn(() =>
    Promise.resolve({
      hits: [{ path: "/demo/gone.md", line: 3, col: 1, text: "a needle" }],
      truncated: false,
      filesSearched: 2,
    }),
  ),
}));
vi.mock("./tasks", () => ({
  detectTasks: () => Promise.resolve([{ id: "make:x", label: "make: x", command: "make x", source: "make" }]),
  lastTaskFor: () => null,
  runTask: () => screen.getByLabelText("shell").focus(),
}));

import { useDocs } from "@store/documents";
import { useProjects } from "@store/projects";
import ProjectPicker, { type PickerMode } from "./ProjectPicker";

const toasts: { title: string; body?: string }[] = [];
const onToast = (e: Event) => void toasts.push((e as CustomEvent).detail);

beforeEach(() => {
  toasts.length = 0;
  window.addEventListener("spark:toast:error", onToast);
  Element.prototype.scrollIntoView = () => {};
  useProjects.getState().openProject("/demo");
  render(
    <>
      <textarea aria-label="editor" />
      <input aria-label="shell" />
      <ProjectPicker />
    </>,
  );
});
afterEach(() => {
  cleanup();
  window.removeEventListener("spark:toast:error", onToast);
  for (const id of useDocs.getState().order) useDocs.getState().close(id);
});

const editor = () => screen.getByLabelText("editor");

async function open(mode: PickerMode) {
  act(() => editor().focus());
  act(() => void window.dispatchEvent(new CustomEvent("spark:project:picker", { detail: { mode } })));
  await waitFor(() => expect(document.querySelector(".pp input")).toBe(document.activeElement));
}

async function closed() {
  await waitFor(() => expect(document.querySelector(".pp")).toBeNull());
  // Radix settles focus a tick after the content unmounts.
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
}

const choose = async (title: string) => fireEvent.click(await screen.findByText(title));
const activePath = () => {
  const { docs, active } = useDocs.getState();
  return active ? docs[active]?.path : null;
};

describe("Quick Open", () => {
  it("goes to an open tab whose file is outside the project", async () => {
    useDocs.getState().open({ name: "notes.md", path: "/home/u/notes.md" });
    useDocs.getState().open({ name: "app.js", path: "/demo/app.js" });
    await open("files");
    await choose("notes.md");
    await waitFor(() => expect(activePath()).toBe("/home/u/notes.md"));
    expect(toasts).toEqual([]);
  });

  it("opens a file of the project", async () => {
    await open("files");
    await choose("app.js");
    await waitFor(() => expect(activePath()).toBe("/demo/app.js"));
  });

  it("says why a file could not be opened", async () => {
    await open("files");
    await choose("gone.md");
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0].title).toBe("Could not open gone.md");
    expect(toasts[0].body).toMatch(/no longer exists/);
  });
});

describe("Find in Files", () => {
  it("says why a hit could not be opened", async () => {
    await open("search");
    fireEvent.change(document.activeElement!, { target: { value: "needle" } });
    await choose("gone.md:3");
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0].title).toBe("Could not open gone.md");
  });
});

describe("the keyboard after the picker", () => {
  it("returns to the editor on Escape", async () => {
    await open("files");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await closed();
    expect(document.activeElement).toBe(editor());
  });

  it("stays in the terminal a task was started in", async () => {
    await open("tasks");
    // As after coming back to the window: Radix now guards the search box.
    const box = document.activeElement as HTMLElement;
    act(() => { box.blur(); box.focus(); });
    await choose("make: x");
    await closed();
    expect(document.activeElement).toBe(screen.getByLabelText("shell"));
  });
});
