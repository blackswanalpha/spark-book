/* A project whose folder is not there: a drive that was unplugged. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const drive = vi.hoisted(() => ({ in: false, made: [] as string[] }));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  stat: vi.fn(async (path: string) => {
    if (!drive.in) throw { kind: "NotFound", data: { path } };
    return { path, isDir: true, isFile: false };
  }),
  mkdir: vi.fn(async (path: string) => { drive.made.push(path); }),
  createFile: vi.fn(async (path: string) => { drive.made.push(path); }),
}));

import { EMPTY_WORKSPACE, useProjects } from "@store/projects";
import { create, createNamed } from "@shell/create";
import { Home } from "./Home";

const film = { id: "/media/disk/film", rootPath: "/media/disk/film", name: "Film", lastOpened: 1, workspace: EMPTY_WORKSPACE };

beforeEach(() => {
  Object.assign(drive, { in: false, made: [] });
  useProjects.setState({ projects: [film], openIds: [film.id], activeId: film.id });
});
afterEach(cleanup);

it("says so, offers nothing that would write there, and looks again when asked", async () => {
  render(<Home project={film} />);
  await screen.findByText(/This folder is not there/);
  expect(screen.queryByRole("button", { name: "New post" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Terminal" })).toBeNull();
  drive.in = true;
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Look again" })); });
  expect(await screen.findByRole("button", { name: "New post" })).toBeTruthy();
  expect(screen.queryByText(/This folder is not there/)).toBeNull();
});

it("is not made anew by starting something in it", async () => {
  const said = vi.fn();
  window.addEventListener("spark:toast:error", said);
  expect(await create("post", "Launch")).toBeNull();
  expect(await createNamed("src/app.ts")).toBeNull();
  window.removeEventListener("spark:toast:error", said);
  expect(drive.made).toEqual([]);
  expect(said).toHaveBeenCalledTimes(2);
});
