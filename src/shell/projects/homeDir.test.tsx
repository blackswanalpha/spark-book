/* The home folder is asked for once, and every path in it reads "~/…". */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const homeDir = vi.hoisted(() => vi.fn(async () => "/home/sam"));
vi.mock("@tauri-apps/api/path", () => ({ homeDir }));
vi.mock("@bridge/commands", async (real) => ({ ...(await real<object>()), isTauri: true }));

import { useShortPath } from "./homeDir";

function Path({ path }: { path: string }) {
  return <p>{useShortPath()(path)}</p>;
}

describe("useShortPath", () => {
  it("shortens what is in the home folder and leaves the rest", async () => {
    render(<><Path path="/home/sam/films/harbour" /><Path path="/mnt/footage" /><Path path="/home/samantha/x" /></>);
    expect(await screen.findByText("~/films/harbour")).toBeTruthy();
    expect(screen.getByText("/mnt/footage")).toBeTruthy();
    expect(screen.getByText("/home/samantha/x")).toBeTruthy();
    expect(homeDir).toHaveBeenCalledTimes(1);
  });
});
