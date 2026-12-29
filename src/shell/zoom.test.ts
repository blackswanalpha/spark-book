import { beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ isTauri: true, setZoom: vi.fn(async () => {}) }));
vi.mock("@bridge/commands", () => ({ get isTauri() { return host.isTauri; } }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: host.setZoom }) }));

import { restoreZoom, zoomIn, zoomOut, zoomReset } from "./zoom";

const pageZoom = () => document.documentElement.style.getPropertyValue("zoom");

beforeEach(() => {
  host.isTauri = true;
  zoomReset();
  document.documentElement.removeAttribute("style");
  host.setZoom.mockClear();
});

it("zooms the webview, so the window's size is in the page's own pixels", () => {
  zoomIn();
  zoomIn();
  zoomOut();
  expect(host.setZoom.mock.calls).toEqual([[1.1], [1.2], [1.1]]);
  expect(pageZoom()).toBe("");
});

it("comes back at the level it was left at", () => {
  zoomIn();
  restoreZoom();
  expect(host.setZoom.mock.calls).toEqual([[1.1], [1.1]]);
});

it("zooms the page itself in a plain browser", () => {
  host.isTauri = false;
  zoomIn();
  expect(pageZoom()).toBe("1.1");
  expect(host.setZoom).not.toHaveBeenCalled();
});
