/* ============================================================
   sparkBook · src/shell/SurfaceBoundary.tsx
   Around the editor of the file in front. An editor that throws goes
   alone: without this React takes the whole window down with it, and
   the terminals, which end their shells as they go.
   ============================================================ */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { reportError } from "@bridge/page";
import { useDocs, viewsOf, type OpenDoc } from "@store/documents";
import { syncDrafts } from "./drafts";
import "./SurfaceBoundary.css";

interface Props { doc: Pick<OpenDoc, "id" | "name" | "mode">; children: ReactNode }

export class SurfaceBoundary extends Component<Props, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("Unknown error") };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportError(`${this.props.doc.mode} editor`, error, info.componentStack);
    syncDrafts();
  }

  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const { doc } = this.props;
    const open = useDocs.getState().docs[doc.id];
    const source = doc.mode !== "code" && open && viewsOf(open).includes("code");
    return (
      <div className="failed" role="alert">
        <Icon name="alert" size={18} />
        <h2>{doc.name} could not be shown</h2>
        <p>This view stopped working. The file on disk was not changed.</p>
        <code>{error instanceof Error ? error.message : String(error)}</code>
        <div className="failed__actions">
          {source && (
            <Button size="sm" variant="primary" onClick={() => useDocs.getState().setMode(doc.id, "code")}>Open the source</Button>
          )}
          <Button size="sm" variant={source ? "ghost" : "primary"} onClick={() => this.setState({ error: null })}>Try again</Button>
        </div>
      </div>
    );
  }
}
