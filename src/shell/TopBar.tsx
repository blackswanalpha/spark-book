/* ============================================================
   sparkBook · src/shell/TopBar.tsx
   The window's own title bar: menu, where you are, terminal and console
   toggles and window controls. The system title bar is off (tauri.conf.json).
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@bridge/commands";
import { Icon } from "@ui/Icon";
import { useWidthSteps } from "@ui/useWidthSteps";
import type { CommandSpec } from "@commands/registry";
import { useProjects } from "@store/projects";
import { useTerminal } from "@store/terminal";
import { needsYou, useThreads } from "@store/threads";
import { toggleConsole, useConsole } from "@/console/layout";
import { MenuBar } from "./MenuBar";
import { ModeSwitch } from "@studio/ModeSwitch";
import { isMac } from "./shortcuts";
import "./TopBar.css";

/** Below the first the views are icons only, see ViewSwitch.css. Below the
    second the open menu hangs under its button, see MenuBar.css. */
const STEPS = [721, 961];

export interface TopBarProps {
  project: string | null;
  /** Folders between the project and the file. */
  folder: string | null;
  file: string | null;
  dirty: boolean;
  sidebarHidden: boolean;
  onShowSidebar: () => void;
  commands: CommandSpec[];
  /** Studio mode, where there is no terminal and no console to show. */
  studio: boolean;
  /** What belongs to the open file, before the window's own buttons. */
  children?: React.ReactNode;
}

/** Whether an agent of the project in front waits for the user: one of its
    threads, or a terminal that rang. */
function useWaiting(): boolean {
  const project = useProjects((s) => s.activeId);
  const thread = useThreads((s) => s.threads.some((t) => t.project === project && !t.settled && needsYou(t)));
  const bell = useTerminal((s) => s.sessions.some((x) => s.bells.has(x.id)));
  return thread || bell;
}

const send = (event: string, detail?: unknown) => window.dispatchEvent(new CustomEvent(event, { detail }));

export function TopBar({ project, folder, file, dirty, sidebarHidden, onShowSidebar, commands, studio, children }: TopBarProps) {
  const terminalOpen = useTerminal((s) => s.isOpen);
  const consoleOpen = useConsole((s) => s.open);
  const waiting = useWaiting();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const title = `${dirty ? "• " : ""}${[file, project].filter(Boolean).join(" — ") || "sparkBook"}`;
    document.title = title;
    if (isTauri) getCurrentWindow().setTitle(title).catch(() => {});
  }, [file, project, dirty]);

  // The window manager maximizes too, not only this button.
  useEffect(() => {
    if (!isTauri) return;
    const w = getCurrentWindow();
    const sync = () => void w.isMaximized().then(setMaximized, () => {});
    sync();
    const off = w.onResized(sync);
    return () => void off.then((un) => un());
  }, []);

  const bar = useRef<HTMLElement>(null);
  useWidthSteps(bar, STEPS);

  return (
    <header className="topbar" ref={bar} data-tauri-drag-region>
      {sidebarHidden && (
        <button type="button" className="topbar__btn" aria-label="Show sidebar" title="Show sidebar (Ctrl+B)" onClick={onShowSidebar}>
          <Icon name="sidebar-toggle" size={16} />
        </button>
      )}
      {sidebarHidden && <ModeSwitch place="bar" />}
      <MenuBar commands={commands} />
      <div className="topbar__where" data-tauri-drag-region>
        {project && (
          <button
            type="button"
            className="topbar__project"
            title="All projects (Ctrl+Shift+E)"
            onClick={() => send("spark:projects:open")}
          >
            {project}
          </button>
        )}
        {file && (
          <>
            {project && <span className="topbar__sep" aria-hidden>/</span>}
            {folder && <span className="topbar__folder" data-tauri-drag-region>{folder}/</span>}
            <span className="topbar__file" data-tauri-drag-region>{file}</span>
            {dirty && <span className="topbar__dirty" role="img" aria-label="unsaved" title="Unsaved" />}
          </>
        )}
      </div>
      {children}
      {!studio && (
        <button
          type="button"
          className="topbar__btn"
          aria-pressed={terminalOpen}
          aria-label="Terminal"
          title="Terminal (Ctrl+J)"
          onClick={() => useTerminal.getState().toggle()}
        >
          <Icon name="terminal" size={16} />
        </button>
      )}
      {!studio && (
        <button
          type="button"
          className="topbar__btn topbar__console"
          aria-pressed={consoleOpen}
          aria-label={waiting ? "Console, something needs you" : "Console"}
          title={waiting ? "Console (Ctrl+.)\nSomething needs you" : "Console (Ctrl+.)"}
          onClick={toggleConsole}
        >
          <Icon name="sidebar-simple" size={16} />
          {waiting && <i className="topbar__waits" />}
        </button>
      )}
      {!isMac && (
        <div className="topbar__window">
          <button type="button" className="topbar__btn" aria-label="Minimize" onClick={() => send("spark:window:minimize")}>
            <Icon name="minimize" size={14} />
          </button>
          <button
            type="button"
            className="topbar__btn"
            aria-label={maximized ? "Restore" : "Maximize"}
            onClick={() => send("spark:window:maximize")}
          >
            <Icon name={maximized ? "restore" : "maximize"} size={13} />
          </button>
          <button
            type="button"
            className="topbar__btn topbar__btn--close"
            aria-label="Close window"
            onClick={() => send("spark:window:close:request")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </header>
  );
}
