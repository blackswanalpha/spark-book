/* sparkBook · src/console/model.test.ts */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LiveAgent, SessionCard } from "@bridge/console";
import type { ThreadInfo } from "@store/threads";
import { byDay, dayName, dollars, entriesOf, sameEntry, moment, standing, wayOn, when } from "./model";

const was = process.env.TZ;
// Its clocks change, which those of the computer that runs this may not.
beforeAll(() => { process.env.TZ = "Europe/Berlin"; });
afterAll(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });

const at = (text: string) => new Date(text).getTime();

const card = (to: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id: "a", cwd: "/p", title: "A", lastPrompt: null, recap: null, branch: null,
  started: 0, updated: 0, prompts: null, pulls: [], cost: null, bytes: 0, ...to,
});
const live = (to: Partial<LiveAgent> = {}): LiveAgent =>
  ({ agent: "claude", session: "a", pid: 1, cwd: "/p", name: null, status: "idle", since: 0, terminal: null, attended: true, ...to });
const thread = (to: Partial<ThreadInfo> = {}) => ({ id: "t", agent: "claude", session: "a", stand: "done", ...to }) as ThreadInfo;

describe("days", () => {
  it("counts the day on which the clocks change as one day", () => {
    // 23 hours long in spring, 25 in autumn.
    expect(new Date("2026-03-28T12:00").getTimezoneOffset()).not.toBe(new Date("2026-03-30T12:00").getTimezoneOffset());
    expect(dayName(at("2026-03-28T23:30"), at("2026-03-29T03:10"))).toBe("Yesterday");
    expect(dayName(at("2026-03-29T01:00"), at("2026-03-30T00:05"))).toBe("Yesterday");
    expect(dayName(at("2026-10-25T00:10"), at("2026-10-26T23:50"))).toBe("Yesterday");
    expect(dayName(at("2026-10-24T23:59"), at("2026-10-26T00:01"))).toBe("Saturday");
  });

  it("names the year only when it is another one", () => {
    const now = at("2027-01-02T09:00");
    expect(dayName(at("2026-12-31T23:59"), now)).toBe("Thursday");
    expect(dayName(at("2026-12-20T12:00"), now)).toMatch(/2026/);
    expect(dayName(at("2026-12-20T12:00"), at("2026-12-31T12:00"))).not.toMatch(/2026/);
    expect(dayName(at("2027-01-01T00:00"), at("2027-01-01T00:00"))).toBe("Today");
    expect(dayName(at("2026-12-31T23:59"), at("2027-01-01T00:00"))).toBe("Yesterday");
  });

  it("puts what follows each other on one day together", () => {
    const now = at("2027-01-01T10:00");
    const times = ["2027-01-01T09:00", "2027-01-01T00:00", "2026-12-31T23:59", "2025-12-31T12:00"].map(at);
    expect(byDay(times, (t) => t, now).map((d) => d.items.length)).toEqual([2, 1, 1]);
    expect(byDay([], (t: number) => t, now)).toEqual([]);
  });

  it("says from when to when, over midnight too", () => {
    const now = at("2027-01-01T10:00");
    expect(when(at("2027-01-01T08:00"), at("2027-01-01T09:30"), now)).toMatch(/^Today, 8\D00.* to 9\D30/);
    expect(when(at("2027-01-01T08:00"), at("2027-01-01T08:00"), now)).not.toMatch(/ to /);
    expect(when(at("2026-12-31T23:30"), at("2027-01-01T00:30"), now)).toMatch(/^Yesterday, .* to today, /);
    expect(moment(at("2027-01-01T08:00"), now)).not.toMatch(/Today/);
    expect(moment(at("2026-12-31T08:00"), now)).toMatch(/^Yesterday, /);
    // In a list a day is named where it begins.
    expect(moment(at("2026-12-31T08:00"), now, at("2026-12-31T07:00"))).not.toMatch(/Yesterday/);
    expect(moment(at("2027-01-01T08:00"), now, at("2026-12-31T07:00"))).toMatch(/^Today, /);
  });
});

describe("sessions", () => {
  it("joins a session with what has it open, by agent and id", () => {
    const [a, b] = entriesOf(
      [card(), card({ agent: "codex" })],
      [live({ status: "busy" })],
      [thread({ agent: "codex" }), thread({ id: "u", session: null })],
    );
    expect([a.live?.status, a.thread]).toEqual(["busy", null]);
    expect([b.live, b.thread?.id]).toEqual([null, "t"]);
  });

  it("says how an open session stands, and where", () => {
    expect(standing({ live: null, thread: null })).toBeNull();
    expect(standing({ live: null, thread: thread() })).toBeNull();
    expect(standing({ live: live({ status: "busy", terminal: "3" }), thread: null })?.says).toBe("Working");
    expect(standing({ live: live({ status: "waiting" }), thread: null })?.says).toBe("Waits for you elsewhere");
    expect(standing({ live: live({ status: "busy" }), thread: thread({ stand: "waiting" }) })?.says).toBe("Waits for you");
  });

  it("never offers to open a session a second time", () => {
    expect(wayOn({ live: null, thread: null })).toEqual({ label: "Resume", way: "resume" });
    expect(wayOn({ live: live({ terminal: "3" }), thread: null })).toEqual({ label: "Show", way: "resume" });
    expect(wayOn({ live: live(), thread: null })).toEqual({ label: "Fork", way: "fork" });
    // Its process is the Studio's own, which hands it over.
    expect(wayOn({ live: live(), thread: thread() })).toEqual({ label: "Resume", way: "resume" });
  });

  it("says when nobody sees the program that has it open", () => {
    expect(standing({ live: live({ status: "busy", attended: false }), thread: null })?.says).toBe("Working in the background");
    expect(wayOn({ live: live({ attended: false }), thread: null }).way).toBe("fork");
  });

  it("knows what of a session can be seen in a list", () => {
    const pulls = [{ number: 1, url: "u", repo: "a/b" }];
    const [was] = entriesOf([card({ pulls })], [live({ status: "busy" })], []);
    const now = (c: Partial<SessionCard>, l: Partial<LiveAgent>) => entriesOf([card({ pulls: [...pulls], ...c })], [live({ status: "busy", ...l })], [])[0];
    expect(sameEntry(was, now({}, { since: 99 }))).toBe(true);
    expect([now({ title: "Else" }, {}), now({ pulls: [] }, {}), now({}, { status: "waiting" }), now({}, { terminal: "3" })].map((e) => sameEntry(was, e)))
      .toEqual([false, false, false, false]);
  });

  it("writes a cost with as much detail as it deserves", () => {
    expect([0, 0.004, 2.5, 99.994, 140.6].map(dollars)).toEqual(["$0.00", "<$0.01", "$2.50", "$99.99", "$141"]);
  });
});
