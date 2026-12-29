/* ============================================================
   sparkBook · src/shell/WindowBoundary.tsx
   Around everything. When the window itself cannot be drawn, loading it
   again brings the session back, and the shells run on until then.
   ============================================================ */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "@bridge/page";
import { keepShells } from "@shell/Terminal/TerminalView";
import "./SurfaceBoundary.css";

export class WindowBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    // Before the views go: each would end its shell on the way out.
    keepShells();
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    document.getElementById("splash")?.remove();
    reportError("window", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="failed failed--window" role="alert">
        <h2>sparkBook stopped working</h2>
        <p>Your tabs and terminals come back when it loads again.</p>
        <div className="failed__actions">
          <button type="button" className="btn btn--primary btn--sm" autoFocus onClick={() => window.location.reload()}>Load again</button>
        </div>
      </div>
    );
  }
}
