/* ============================================================
   sparkBook · src/shell/TerminalPanel.tsx

   The terminal drawer and its pop-out twin.

   The drawer owns chrome; the shells live in the Rust host
   (src-tauri/src/pty.rs) and the grids are painted by TerminalView.

   Tabs: one tab per shell, "+" opens another. Every session stays
   mounted and the inactive ones are hidden, because TerminalView
   kills its shell on unmount.

   Root: "Restart as root" respawns the active session through
   pkexec/sudo. The OS collects the password on its own; the app
   never sees, stores or forwards a credential.
   ============================================================ */
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Icon } from "@ui/Icon";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { useTerminal, mountedSessions, DEFAULT_PANEL, type RestoredTab } from "@store/terminal";
import { useSettings } from "@store/settings";
import { isTauri } from "@bridge/commands";
import { ptyRootSupport, type PtyPrivilege, type RootSupport } from "@bridge/pty";
import { AGENTS, newShell, shellHome, startAgent } from "./agents";
import { TerminalView, detachOnUnmount, type TerminalStatus } from "./Terminal/TerminalView";
import {
  cleanName,
  createSession,
  closeSession as removeSession,
  currentCwd,
  cycleFrom,
  displayName,
  keptName,
  restarted,
  sessionTooltip,
  nextActiveAfterClose,
  patchSession,
  type TerminalSession,
} from "./Terminal/sessions";
import "./TerminalPanel.css";

const DRAWER_MIN = 120;

/** One tab as handed to the pop-out window in its URL. One whose shell had
    ended has none to adopt. */
export type PoppedTab = RestoredTab;

/* ---------- Attention ----------

   For the pop-out window, which has no terminal store. A bell (or a notification OSC) from a shell the user is not looking
   at marks its tab, so a long build or an agent waiting on a question
   is noticed without polling every tab. Looking at the tab clears it. */

function useAttention(activeId: string | null) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const clear = useCallback((id: string | null) => {
    if (!id) return;
    setIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const ring = useCallback((id: string) => {
    // The tab in front of a focused window needs no badge.
    if (id === activeRef.current && document.hasFocus()) return;
    setIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);

  useEffect(() => clear(activeId), [activeId, clear]);
  useEffect(() => {
    const onFocus = () => clear(activeRef.current);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [clear]);

  return { attention: ids, ring };
}

/* ---------- Tab strip ---------- */

function SessionTabs({
  sessions,
  activeId,
  attention,
  onSelect,
  onClose,
  onAdd,
  onRename,
  addMenu,
  children,
}: {
  sessions: TerminalSession[];
  activeId: string | null;
  /** Sessions that rang the bell since they were last looked at. */
  attention?: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onAdd: () => void;
  /** Name a tab; null clears the name. */
  onRename: (id: string, name: string | null) => void;
  /** Shown beside "+". */
  addMenu?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const countRef = useRef(sessions.length);

  /* Renaming: double-click a tab, press F2 on it, or run "Terminal:
     Rename Tab". Many shells in one project all read "src" otherwise. */
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const startRename = useCallback(
    (id: string) => {
      const s = sessions.find((x) => x.id === id);
      if (s) setRenaming({ id, draft: s.name ?? displayName(s) });
    },
    [sessions],
  );
  const commitRename = useCallback(() => {
    setRenaming((r) => {
      if (r) onRename(r.id, cleanName(r.draft));
      return null;
    });
  }, [onRename]);
  useEffect(() => {
    const onReq = () => {
      if (activeId) startRename(activeId);
    };
    window.addEventListener("spark:terminal:rename", onReq);
    return () => window.removeEventListener("spark:terminal:rename", onReq);
  }, [activeId, startRename]);

  /* A new tab is appended off the right edge once the strip fills up;
     scrolling to it is the difference between "+" appearing to work and
     appearing to do nothing. */
  useEffect(() => {
    if (sessions.length > countRef.current) {
      const el = stripRef.current;
      if (el) el.scrollLeft = el.scrollWidth;
    }
    countRef.current = sessions.length;
  }, [sessions.length]);

  const focusTab = useCallback((id: string) => {
    stripRef.current?.querySelector<HTMLElement>(`[id="term-tab-${id}"]`)?.focus();
  }, []);

  /* Only the active tab is a tab stop (roving tabindex), so the arrows
     are the only way to reach the others from the keyboard. And once a
     tab's own close button is gone the keyboard lands on the body; put
     it on whichever tab took over instead. A surface holding focus is
     left alone — it is the user typing — and a new shell takes the
     keyboard itself. */
  const seenRef = useRef<{ activeId: string | null; count: number } | null>(null);
  useEffect(() => {
    const seen = seenRef.current;
    seenRef.current = { activeId, count: sessions.length };
    // Only a change moves the keyboard: the strip mounting at boot must
    // not pull it anywhere.
    if (!seen || !activeId || (seen.activeId === activeId && seen.count === sessions.length)) return;
    const focus = document.activeElement;
    const strip = stripRef.current;
    const closed = sessions.length < seen.count;
    if ((closed && focus === document.body) || (strip && focus && strip.contains(focus))) focusTab(activeId);
  }, [activeId, sessions.length, focusTab]);

  const onTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, id: string) => {
    const idx = sessions.findIndex((s) => s.id === id);
    let target: TerminalSession | undefined;
    switch (e.key) {
      case "Enter":
      case " ":
        target = sessions[idx];
        break;
      case "ArrowRight":
        target = sessions[(idx + 1) % sessions.length];
        break;
      case "ArrowLeft":
        target = sessions[(idx - 1 + sessions.length) % sessions.length];
        break;
      case "Home":
        target = sessions[0];
        break;
      case "End":
        target = sessions[sessions.length - 1];
        break;
      case "Delete":
        e.preventDefault();
        onClose(id);
        return;
      case "F2":
        e.preventDefault();
        startRename(id);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (!target) return;
    onSelect(target.id);
    focusTab(target.id);
  };

  return (
    <div className="term__tabs">
      <div className="term__tabList" role="tablist" aria-label="Terminal sessions" ref={stripRef}>
        {sessions.map((s) => {
          const active = s.id === activeId;
          return (
            <div
              key={s.id}
              className={`term__tab ${active ? "is-active" : ""}`}
              // The close control is a button, so the tab itself cannot be
              // one — a button inside a button is invalid and Firefox drops
              // the inner one's clicks.
              role="tab"
              tabIndex={active ? 0 : -1}
              id={`term-tab-${s.id}`}
              aria-selected={active}
              aria-controls={`term-panel-${s.id}`}
              title={sessionTooltip(s)}
              onClick={() => onSelect(s.id)}
              onDoubleClick={() => startRename(s.id)}
              onKeyDown={(e) => onTabKeyDown(e, s.id)}
              onAuxClick={(e) => {
                // Middle-click closes, as it does on the editor's own tabs.
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(s.id);
                }
              }}
            >
              <Icon
                name={s.privilege === "root" ? "alert" : "terminal"}
                size={13}
                className={s.privilege === "root" ? "term__tabIcon--root" : undefined}
              />
              {renaming?.id === s.id ? (
                <input
                  className="term__tabRename"
                  value={renaming.draft}
                  aria-label="Tab name"
                  placeholder={displayName({ ...s, name: null })}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setRenaming({ id: s.id, draft: e.target.value })}
                  onBlur={commitRename}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    // The tab's own keys (arrows, Delete, Enter) must not
                    // act while its name is being typed.
                    e.stopPropagation();
                    if (e.key === "Enter") commitRename();
                    else if (e.key === "Escape") setRenaming(null);
                  }}
                />
              ) : (
                <span className="term__tabName">{displayName(s)}</span>
              )}
              {attention?.has(s.id) && (
                <span className="term__tabBell" role="status" aria-label="Needs attention" />
              )}
              <button
                type="button"
                className="term__tabClose"
                aria-label={`Close ${displayName(s)}`}
                title="Close terminal"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(s.id);
                }}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          className="term__tabAdd"
          aria-label="New terminal"
          title="New terminal"
          onClick={onAdd}
        >
          <Icon name="plus" size={14} />
        </button>
        {addMenu}
      </div>

      <span className="term__tabs-gap" aria-hidden />
      {children}
    </div>
  );
}

/* ---------- Surfaces ---------- */

function SessionSurfaces({
  sessions,
  activeId,
  holderClass,
  focusOnShow = true,
  onStatus,
  onTitle,
  onCwd,
  onBell,
}: {
  sessions: TerminalSession[];
  activeId: string | null;
  holderClass: string;
  /** See TerminalView: off while the panel is showing what a restore put back. */
  focusOnShow?: boolean;
  onStatus: (id: string, s: TerminalStatus) => void;
  onTitle: (id: string, t: string | null) => void;
  onCwd: (id: string, cwd: string) => void;
  onBell?: (id: string) => void;
}) {
  const report = useRef({ onStatus, onTitle, onCwd, onBell });
  report.current = { onStatus, onTitle, onCwd, onBell };
  return (
    <>
      {sessions.map((s) => (
        <div
          key={s.id}
          className={holderClass}
          role="tabpanel"
          id={`term-panel-${s.id}`}
          aria-labelledby={`term-tab-${s.id}`}
          hidden={s.id !== activeId}
        >
          <SessionView
            // cwd and privilege are part of the session's identity: a
            // change to either is a different shell, and remounting stops
            // the view painting the previous session's grid for a frame.
            key={`${s.cwd}::${s.privilege}::${s.restartKey}`}
            id={s.id}
            cwd={s.cwd}
            privilege={s.privilege}
            restartKey={s.restartKey}
            adopt={s.adopt}
            initialInput={s.initialInput}
            focusOnShow={focusOnShow}
            report={report}
          />
        </div>
      ))}
    </>
  );
}

type Report = {
  onStatus: (id: string, s: TerminalStatus) => void;
  onTitle: (id: string, t: string | null) => void;
  onCwd: (id: string, cwd: string) => void;
  onBell?: (id: string) => void;
};

/** One shell. An agent writes its name again many times a second, and each
    time used to draw every shell of every project. */
const SessionView = memo(function SessionView({ id, report, ...view }: {
  id: string;
  report: React.MutableRefObject<Report>;
} & Pick<React.ComponentProps<typeof TerminalView>, "cwd" | "privilege" | "restartKey" | "adopt" | "initialInput" | "focusOnShow">) {
  return (
    <TerminalView
      {...view}
      onStatus={(st) => report.current.onStatus(id, st)}
      onTitle={(t) => report.current.onTitle(id, t)}
      onCwd={(c) => report.current.onCwd(id, c)}
      onBell={() => report.current.onBell?.(id)}
    />
  );
});

/* ---------- Drawer ---------- */

/** Room the editor keeps above the drawer. */
const EDITOR_MIN = 120;

/**
 * The terminal at the foot of the window.
 *
 * Every open project's shells are mounted here, side by side under one
 * parent, and only the front project's active one is shown. TerminalView
 * ends its shell when it unmounts, so neither hiding the drawer nor
 * switching projects may take a view away: a dev server started in one
 * project keeps running while you work in another.
 */
export const TerminalDrawer = memo(function TerminalDrawer() {
  const open = useTerminal((s) => s.isOpen);
  const project = useTerminal((s) => s.project);
  const sessions = useTerminal((s) => s.sessions);
  const mounted = useTerminal(useShallow(mountedSessions));
  const activeId = useTerminal((s) => s.activeId);
  const bells = useTerminal((s) => s.bells);
  const statuses = useTerminal((s) => s.statuses);
  const mobile = useTerminal((s) => s.mobile);
  const height = useTerminal((s) => s.panel.h);
  const {
    setMobile, ensureSession, closeSession, setActiveSession, setPrivilege, restartSession,
    setSessionTitle, setSessionCwd, renameSession, setStatus, setPanelRect, ring, seen, close,
  } = useTerminal.getState();
  const mobileW = useSettings((s) => s.settings.terminal.mobileWidth);
  const mobileH = useSettings((s) => s.settings.terminal.mobileHeight);
  /* Shells a restore put back must not take the keyboard off the editor. */
  const restoredOpen = useTerminal((s) => s.restoredOpen);

  const [rootSupport, setRootSupport] = useState<RootSupport | null>(null);
  const [popping, setPopping] = useState(false);
  const [tall, setTall] = useState(false);
  const ref = useRef<HTMLElement | null>(null);

  const active = sessions.find((s) => s.id === activeId) ?? null;

  useEffect(() => {
    if (open) ensureSession(shellHome());
  }, [open, project, ensureSession]);

  // Looking at a shell answers its bell.
  useEffect(() => {
    seen();
    window.addEventListener("focus", seen);
    return () => window.removeEventListener("focus", seen);
  }, [open, activeId, seen]);

  useEffect(() => {
    const onCycle = (e: Event) => {
      const step = (e as CustomEvent<{ step: 1 | -1 }>).detail?.step ?? 1;
      useTerminal.getState().cycleSession(step);
    };
    window.addEventListener("spark:terminal:new", newShell);
    window.addEventListener("spark:terminal:cycle", onCycle);
    return () => {
      window.removeEventListener("spark:terminal:new", newShell);
      window.removeEventListener("spark:terminal:cycle", onCycle);
    };
  }, []);

  useEffect(() => {
    if (!open || !isTauri) return;
    let cancelled = false;
    ptyRootSupport().then(
      (s) => { if (!cancelled) setRootSupport(s); },
      () => { if (!cancelled) setRootSupport({ available: false, method: "none", alreadyRoot: false }); },
    );
    return () => { cancelled = true; };
  }, [open]);

  /* The height goes straight on the element while the pointer is down, and
     into the store on release: a store write a frame would re-render every
     tab, and each one costs the shells a resize. */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = el.offsetHeight;
    let h = startH;
    const onMove = (ev: PointerEvent) => {
      h = Math.max(DRAWER_MIN, startH + startY - ev.clientY);
      el.style.height = `${h}px`;
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("lostpointercapture", onUp);
      // What fitted, not what was asked for.
      setPanelRect({ h: el.offsetHeight });
      el.style.height = `${el.offsetHeight}px`;
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("lostpointercapture", onUp);
  };

  const onHandleKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 24;
    const by = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
    if (!by || !ref.current) return;
    e.preventDefault();
    setPanelRect({ h: Math.max(DRAWER_MIN, ref.current.offsetHeight + by) });
  };

  /* Pop out into a real OS window. The shells live in the Rust host, so
     the tabs MOVE: each running one is adopted by the new window
     (whatever it is running keeps running), a tab whose shell has ended
     is respawned there, and the drawer gives them all up. */
  const popOut = async () => {
    if (!isTauri || popping) return;
    setPopping(true);
    try {
      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const existing = await WebviewWindow.getByLabel("terminal");
      if (existing) {
        await existing.setFocus();
        return;
      }
      const cwd = active ? currentCwd(active) : shellHome();
      const moving: PoppedTab[] = sessions.map((s) => {
        const st = statuses[s.id];
        return {
          cwd: currentCwd(s),
          privilege: s.privilege,
          label: s.label,
          name: s.name ?? null,
          remote: s.remote,
          adopt: st?.phase === "running" ? st.id : undefined,
        };
      });
      const params = new URLSearchParams({
        terminal: "1",
        cwd,
        privilege: active?.privilege ?? "user",
        mobile: mobile ? "1" : "0",
        tabs: JSON.stringify(moving),
        active: String(Math.max(0, sessions.findIndex((s) => s.id === activeId))),
      });
      const options = {
        url: `index.html?${params.toString()}`,
        title: `Terminal — ${cwd}`,
        // The phone surface, or a comfortable shell. 40 + 36 + 8 is the
        // pop-out's own bar, tab strip and padding.
        width: mobile ? mobileW + 10 : 860,
        height: mobile ? mobileH + 84 : 520,
        resizable: true,
        decorations: true,
        focus: true,
      };
      const spawn = (parent?: string) =>
        new Promise<void>((resolve, reject) => {
          const w = new WebviewWindow("terminal", parent ? { ...options, parent } : options);
          void w.once("tauri://created", () => resolve());
          void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
        });
      // Parented to the main window so it stays above it instead of
      // sinking behind the editor the moment you click back into it.
      // A window manager that refuses the parent relationship should
      // cost you the z-order, not the terminal.
      await spawn("main").catch(() => spawn());
      // The window exists; from here the shells are its. Unmounting the
      // views would end them, so mark each one as leaving first.
      for (const tab of moving) if (tab.adopt) detachOnUnmount(tab.adopt);
      useTerminal.getState().reset();
    } catch (err) {
      window.dispatchEvent(new CustomEvent("spark:toast:error", {
        detail: { title: "Could not open a terminal window", body: String((err as Error)?.message ?? err) },
      }));
    } finally {
      setPopping(false);
    }
  };

  // Nothing has been started in any project, so nothing would be lost.
  if (!open && mounted.length === 0) return null;

  const isRoot = active?.privilege === "root";
  const rootBlocked = rootSupport != null && !rootSupport.available;
  const status = activeId ? statuses[activeId] : undefined;
  const ended = status?.phase === "exited" || status?.phase === "failed";

  const menu: DropdownEntry[] = [
    { id: "restart", label: "Restart shell", icon: "refresh", disabled: !active },
    { id: "rename", label: "Rename tab", icon: "pencil", disabled: !active },
    {
      id: "root", icon: "alert", disabled: rootBlocked || !active,
      label: rootBlocked ? "Root shell (needs pkexec or sudo)" : isRoot ? "Switch to a user shell" : "Restart as root",
    },
    { separator: true, id: "sep" },
    { id: "mobile", label: mobile ? "Full width" : `Phone width (${mobileW}px)`, icon: mobile ? "desktop" : "mobile" },
    ...(isTauri ? [{ id: "pop", label: "Move to its own window", icon: "external", disabled: popping } as const] : []),
  ];
  const onMenu = (id: string) => {
    if (id === "mobile") setMobile(!mobile);
    else if (id === "pop") void popOut();
    else if (!active) return;
    else if (id === "restart") restartSession(active.id);
    else if (id === "rename") window.dispatchEvent(new CustomEvent("spark:terminal:rename"));
    else if (id === "root") setPrivilege(active.id, isRoot ? "user" : "root");
  };

  return (
    <section
      ref={ref}
      className={["term", "term--drawer", isRoot && "term--root", mobile && "term--mobile", tall && "term--tall"].filter(Boolean).join(" ")}
      hidden={!open}
      aria-label="Terminal"
      style={{ height, "--editor-min": `${EDITOR_MIN}px`, "--term-mobile-w": `${mobileW}px` } as React.CSSProperties}
    >
      {!tall && (
        <div
          className="term__resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
          aria-valuenow={Math.round(height)}
          aria-valuemin={DRAWER_MIN}
          tabIndex={0}
          onPointerDown={startResize}
          onKeyDown={onHandleKey}
          onDoubleClick={() => setPanelRect({ h: DEFAULT_PANEL.h })}
        />
      )}
      <SessionTabs
        sessions={sessions}
        activeId={activeId}
        attention={bells}
        onSelect={setActiveSession}
        onClose={closeSession}
        onAdd={newShell}
        onRename={renameSession}
        addMenu={
          <DropdownRoot>
            <DropdownTrigger asChild>
              <button type="button" className="term__tabAdd term__tabAdd--menu" aria-label="Start an agent" title="Start an agent">
                <Icon name="chevron-down" size={11} />
              </button>
            </DropdownTrigger>
            <DropdownContent
              entries={AGENTS.map((a) => ({ id: a.id, label: a.name, icon: "terminal", shortcut: a.command }))}
              onSelect={(id) => {
                const agent = AGENTS.find((a) => a.id === id);
                if (agent) startAgent(agent);
              }}
            />
          </DropdownRoot>
        }
      >
        {isRoot && <span className="term__rootMark">root</span>}
        {ended && (
          <button type="button" className="term__ended" onClick={() => active && restartSession(active.id)}>
            <Icon name="refresh" size={12} />
            <span>{status.phase === "exited" ? `Ended (${status.code}). Restart` : "Could not start. Try again"}</span>
          </button>
        )}
        <DropdownRoot>
          <DropdownTrigger asChild>
            <button type="button" className="term__icon-btn" aria-label="Terminal options" title="Terminal options">
              <Icon name="more" size={15} />
            </button>
          </DropdownTrigger>
          <DropdownContent align="end" entries={menu} onSelect={onMenu} />
        </DropdownRoot>
        <button
          type="button"
          className="term__icon-btn"
          aria-pressed={tall}
          aria-label={tall ? "Shrink terminal" : "Fill the window"}
          title={tall ? "Shrink terminal" : "Fill the window"}
          onClick={() => setTall((v) => !v)}
        >
          <Icon name={tall ? "restore" : "maximize"} size={14} />
        </button>
        <button type="button" className="term__icon-btn" aria-label="Hide terminal" title="Hide terminal (Ctrl+J)" onClick={close}>
          <Icon name="close" size={14} />
        </button>
      </SessionTabs>
      <SessionSurfaces
        sessions={mounted}
        activeId={activeId}
        holderClass="term__holder"
        focusOnShow={!restoredOpen}
        onStatus={setStatus}
        onTitle={setSessionTitle}
        onCwd={setSessionCwd}
        onBell={ring}
      />
    </section>
  );
});

/* ---------- Pop-out window ---------- */

/**
 * Terminal-only view for the pop-out window (`index.html?terminal=1`).
 * Same tabs, "+" and mobile toggle as the panel; no panel chrome.
 *
 * Its sessions are local state rather than the store: this is a separate
 * webview with its own module instances, so the store here would be a
 * second empty one pretending to be shared. The transitions come from
 * sessions.ts, which is what the two actually have in common.
 */
export function TerminalStandaloneInner({
  cwd,
  privilege = "user",
  initialMobile = false,
  tabs,
  activeIndex = 0,
}: {
  cwd: string;
  privilege?: PtyPrivilege;
  initialMobile?: boolean;
  /** The panel's tabs, when this window was popped out of it. */
  tabs?: PoppedTab[];
  activeIndex?: number;
}) {
  /* One state object rather than three: adding and closing a tab move the
     list, the focus and the ordinal together, and splitting them meant
     calling setActiveId from inside a setSessions updater — a side effect
     in what React treats as pure, which it may run twice. */
  const [state, setState] = useState<{
    sessions: TerminalSession[];
    activeId: string | null;
    nextOrdinal: number;
  }>(() => {
    const seed: PoppedTab[] = tabs?.length ? tabs : [{ cwd, privilege, label: "Terminal 1" }];
    const sessions = seed.map((t, i) => ({
      ...createSession(t.cwd, t.privilege, i + 1),
      label: t.label,
      ...keptName(t),
      adopt: t.adopt,
    }));
    const idx = activeIndex >= 0 && activeIndex < sessions.length ? activeIndex : 0;
    return { sessions, activeId: sessions[idx].id, nextOrdinal: sessions.length + 1 };
  });
  const { sessions, activeId } = state;
  const { attention, ring } = useAttention(activeId);

  const [mobile, setMobile] = useState(initialMobile);
  const mobileW = useSettings((s) => s.settings.terminal.mobileWidth);
  const mobileH = useSettings((s) => s.settings.terminal.mobileHeight);

  const active = sessions.find((s) => s.id === activeId) ?? null;

  useEffect(() => {
    const name = active ? displayName(active) : "Terminal";
    document.title = `${name} — ${active ? currentCwd(active) : cwd}`;
  }, [active, cwd]);

  const setActiveId = useCallback((id: string) => {
    setState((st) => (st.activeId === id ? st : { ...st, activeId: id }));
  }, []);

  const onClose = useCallback((id: string) => {
    setState((st) => ({
      ...st,
      activeId: nextActiveAfterClose(st.sessions, id, st.activeId),
      sessions: removeSession(st.sessions, id),
    }));
  }, []);

  /* Closing the last shell in a window whose only job is that shell closes
     the window. Done as an effect, not inside the updater above, so it
     fires once per actual transition. */
  useEffect(() => {
    if (sessions.length > 0) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().close())
      .catch(() => {});
  }, [sessions.length]);

  const onAdd = useCallback(() => {
    setState((st) => {
      // A new tab starts where the active one did; the pop-out has no file
      // tree to derive a different directory from.
      const from = st.sessions.find((s) => s.id === st.activeId) ?? st.sessions[st.sessions.length - 1];
      const session = createSession(
        from ? currentCwd(from) : cwd,
        from?.privilege ?? privilege,
        st.nextOrdinal,
      );
      return {
        sessions: [...st.sessions, session],
        activeId: session.id,
        nextOrdinal: st.nextOrdinal + 1,
      };
    });
  }, [cwd, privilege]);

  const onTitle = useCallback((id: string, title: string | null) => {
    setState((st) => {
      const sessions = patchSession(st.sessions, id, { title });
      return sessions === st.sessions ? st : { ...st, sessions };
    });
  }, []);

  const onCwd = useCallback((id: string, liveCwd: string) => {
    setState((st) => {
      const sessions = patchSession(st.sessions, id, { liveCwd });
      return sessions === st.sessions ? st : { ...st, sessions };
    });
  }, []);

  const onRename = useCallback((id: string, name: string | null) => {
    setState((st) => ({ ...st, sessions: patchSession(st.sessions, id, { name }) }));
  }, []);

  /* Ctrl+PageUp / Ctrl+PageDown move between tabs, as in the panel. */
  useEffect(() => {
    const onCycle = (e: Event) => {
      const step = (e as CustomEvent<{ step: 1 | -1 }>).detail?.step ?? 1;
      setState((st) => {
        const next = cycleFrom(st.sessions, st.activeId, step);
        return next === st.activeId ? st : { ...st, activeId: next };
      });
    };
    window.addEventListener("spark:terminal:cycle", onCycle);
    return () => window.removeEventListener("spark:terminal:cycle", onCycle);
  }, []);

  const onRestart = useCallback(() => {
    setState((st) => ({
      ...st,
      sessions: st.sessions.map((s) =>
        s.id === st.activeId ? restarted(s) : s,
      ),
    }));
  }, []);

  /* Remember the desktop size once, so leaving mobile returns the window
     to what the user had rather than to a hard-coded default. */
  const desktopSizeRef = useRef<{ width: number; height: number } | null>(null);

  const toggleMobile = useCallback(async () => {
    const next = !mobile;
    setMobile(next);
    try {
      const { getCurrentWindow, LogicalSize } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      if (next) {
        const factor = await win.scaleFactor();
        const current = (await win.innerSize()).toLogical(factor);
        desktopSizeRef.current = { width: current.width, height: current.height };
        // bar (32) + tab strip (32) + the body's 4px padding either side.
        await win.setSize(new LogicalSize(mobileW + 8, mobileH + 32 + 32 + 8));
      } else if (desktopSizeRef.current) {
        const { width, height } = desktopSizeRef.current;
        await win.setSize(new LogicalSize(width, height));
      }
    } catch {
      /* not under Tauri — the CSS constraint is the whole effect */
    }
  }, [mobile, mobileW, mobileH]);

  const noop = useCallback(() => {}, []);

  return (
    <div
      className={`term-standalone ${mobile ? "term--mobile is-mobile" : ""}`}
      style={
        { "--term-mobile-w": `${mobileW}px`, "--term-mobile-h": `${mobileH}px` } as React.CSSProperties
      }
    >
      <div className="term-standalone__bar">
        <Icon name="terminal" size={14} />
        <span className="term-standalone__name">{active ? displayName(active) : "Terminal"}</span>
        <span className="term-standalone__cwd">{active?.cwd ?? cwd}</span>
        <span className="term-standalone__gap" aria-hidden />
        <button
          type="button"
          className={`term__icon-btn ${mobile ? "is-on" : ""}`}
          aria-pressed={mobile}
          aria-label={mobile ? "Leave mobile view" : "Mobile view"}
          title={
            mobile
              ? "Back to the full window"
              : `Mobile view — ${mobileW}×${mobileH} (change it in Settings → Terminal)`
          }
          onClick={() => void toggleMobile()}
        >
          <Icon name={mobile ? "desktop" : "mobile"} size={15} />
        </button>
      </div>

      <SessionTabs
        sessions={sessions}
        activeId={activeId}
        attention={attention}
        onSelect={setActiveId}
        onClose={onClose}
        onAdd={onAdd}
        onRename={onRename}
      >
        <button
          type="button"
          className="term__btn term__btn--sm"
          title="Restart this shell"
          disabled={!active}
          onClick={onRestart}
        >
          <Icon name="refresh" size={13} />
          <span>Restart</span>
        </button>
      </SessionTabs>

      <SessionSurfaces
        sessions={sessions}
        activeId={activeId}
        holderClass="term-standalone__body"
        onStatus={noop}
        onTitle={onTitle}
        onCwd={onCwd}
        onBell={ring}
      />
    </div>
  );
}
