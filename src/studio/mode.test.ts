import { beforeEach, describe, expect, it, vi } from "vitest";

const went = vi.hoisted(() => [] as string[]);
vi.mock("@shell/projectSession", () => ({
  activateProject: async (root: string) => {
    went.push(root);
    const { useProjects } = await import("@store/projects");
    useProjects.setState({ activeId: root });
    return true;
  },
}));

import { useDocs } from "@store/documents";
import { useProjects } from "@store/projects";
import { useThreads, type ThreadInfo } from "@store/threads";
import { setMode, showThread } from "./mode";

const settle = () => new Promise((r) => setTimeout(r, 0));
const thread = (id: string, root: string) => ({ id, root, project: root, agent: "claude", title: id, stand: "done", settled: false }) as ThreadInfo;

describe("Terminal mode", () => {
  beforeEach(async () => {
    setMode("terminal");
    await settle();
    went.length = 0;
    useProjects.setState({ projects: ["/a", "/b", "/c"].map((p) => ({ id: p, rootPath: p, name: p })) as never, openIds: ["/a", "/b", "/c"], activeId: "/a" });
    useThreads.setState({ threads: [thread("one", "/b"), thread("two", "/c")], activeId: null });
    useDocs.setState({ active: null });
  });

  it("has its own project in front again after a look at threads of others", async () => {
    showThread("one"); await settle();
    showThread("two"); await settle();
    expect(useProjects.getState().activeId).toBe("/c");
    setMode("terminal"); await settle();
    expect(went).toEqual(["/b", "/c", "/a"]);
  });

  it("goes along where the user went on in the other project", async () => {
    showThread("one"); await settle();
    useDocs.setState({ active: "film" });
    setMode("terminal"); await settle();
    expect(useProjects.getState().activeId).toBe("/b");
    // Or chose one.
    setMode("studio");
    showThread("two"); await settle();
    useProjects.setState({ activeId: "/a" });
    setMode("terminal"); await settle();
    expect(useProjects.getState().activeId).toBe("/a");
  });
});
