/* ============================================================
   sparkBook · src/studio/director/ThreadBoundary.tsx
   Around the thread in front. What cannot be drawn goes alone: without
   this React takes the whole window down with it, shells and all.
   ============================================================ */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "@bridge/page";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import "@shell/SurfaceBoundary.css";
import { threadInTerminal } from "../mode";

export class ThreadBoundary extends Component<{ id: string; children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("Unknown error") };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportError("thread", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <div className="failed" role="alert">
        <Icon name="alert" size={18} />
        <h2>This thread could not be shown</h2>
        <p>The conversation is kept, and its agent was not stopped.</p>
        <code>{error instanceof Error ? error.message : String(error)}</code>
        <div className="failed__actions">
          <Button size="sm" variant="primary" onClick={() => this.setState({ error: null })}>Try again</Button>
          <Button size="sm" variant="ghost" onClick={() => void threadInTerminal(this.props.id)}>Go on in a terminal</Button>
        </div>
      </div>
    );
  }
}
