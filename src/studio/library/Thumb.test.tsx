import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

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

it("shows a film whose size comes after it stopped, and an icon for one without a picture", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
  const file = { path: "/b.vob", modified: 1, size: 9 } as Parameters<typeof Thumb>[0]["file"];
  const { container } = render(<Thumb file={file} />);
  await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
  const film = container.querySelector("video")!;
  let at = 0;
  Object.defineProperties(film, { duration: { value: 4 }, currentTime: { get: () => at, set: (t) => { at = t; } }, videoWidth: { value: 0, configurable: true }, videoHeight: { value: 1600, configurable: true } });
  fireEvent(film, new Event("loadedmetadata"));
  fireEvent(film, new Event("seeked"));
  at = 2;
  fireEvent(film, new Event("timeupdate"));
  expect(film.style.opacity).toBe("0");
  expect(container.querySelector(".thumb > svg, .thumb > :not(video):not(time)")).toBeTruthy();
  Object.defineProperty(film, "videoWidth", { value: 900 });
  fireEvent(film, new Event("resize"));
  expect(film.style.opacity).toBe("");
  expect(film.dataset.tall).toBe("true");
});
