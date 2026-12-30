import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

vi.mock("./thumbs", async (real) => ({ ...(await real<object>()), useMediaUrl: (path: string | null) => path && `asset://${path}` }));
import { Thumb } from "./Thumb";

afterEach(cleanup);

it("empties a film that leaves the list, and only then", async () => {
  const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const file = { path: "/a.mp4", modified: 1, size: 9 } as Parameters<typeof Thumb>[0]["file"];
  // Strict mode runs every effect twice.
  const { container, unmount } = render(<StrictMode><Thumb file={file} /></StrictMode>);
  await waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toBe("asset:///a.mp4"));
  const film = container.querySelector("video")!;
  load.mockClear();
  unmount();
  expect(film.hasAttribute("src")).toBe(false);
  expect(load).toHaveBeenCalledTimes(1);
});
