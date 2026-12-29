/* sparkBook — naming a project in the sidebar, from the keyboard */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EMPTY_WORKSPACE, useProjects } from "@store/projects";
import { ProjectNav } from "./ProjectNav";

const field = () => screen.queryByRole<HTMLInputElement>("textbox", { name: "Project name" });
const row = () => document.querySelector<HTMLElement>(".pnav__main");
const nameOf = () => useProjects.getState().projects[0].name;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
/** Radix settles focus a tick after a menu has gone. */
const settled = async () => {
  await waitFor(() => expect(document.querySelector(".dd-menu")).toBeNull());
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
};

beforeEach(() => {
  useProjects.setState({
    projects: [{ id: "/demo", rootPath: null, name: "demo", lastOpened: 1, workspace: EMPTY_WORKSPACE }],
    openIds: ["/demo"], activeId: "/demo",
  });
  render(<ProjectNav />);
});
afterEach(cleanup);

async function renameFromMenu() {
  const more = screen.getByRole("button", { name: "demo: more" });
  act(() => more.focus());
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
  await settled();
}
function renameFromRow() {
  act(() => row()!.focus());
  press("F2");
}

describe("renaming a project", () => {
  it("starts from its menu with the whole name selected", async () => {
    await renameFromMenu();
    expect(document.activeElement).toBe(field());
    expect([field()!.selectionStart, field()!.selectionEnd]).toEqual([0, 4]);
  });

  it.each([["its menu", renameFromMenu], ["F2", renameFromRow]])("from %s, Enter keeps the name and Escape does not", async (_from, start) => {
    await start();
    fireEvent.change(field()!, { target: { value: "Nope" } });
    press("Escape");
    expect([field(), nameOf(), document.activeElement]).toEqual([null, "demo", row()]);

    await start();
    fireEvent.change(field()!, { target: { value: "Third" } });
    // The row that takes the keyboard would be pressed by the same key.
    expect(press("Enter")).toBe(false);
    expect([field(), nameOf(), document.activeElement]).toEqual([null, "Third", row()]);
  });

  it("keeps the name when the keyboard goes elsewhere, and leaves it there", () => {
    renameFromRow();
    fireEvent.change(field()!, { target: { value: "Third" } });
    const add = screen.getByRole("button", { name: "Add a project" });
    act(() => add.focus());
    expect([field(), nameOf(), document.activeElement]).toEqual([null, "Third", add]);
  });
});
