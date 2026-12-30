/* sparkBook · src/studio/director/Diff.tsx · a unified diff, and the files a turn changed. */
import { memo, useMemo, useState } from "react";
import { Icon } from "@ui/Icon";
import { filesOf, type FileChange, type Turn } from "../../agents/thread";
import { showFile } from "../mode";
import { inside, plural } from "./words";

/** Drawn at once. The rest is a click away. */
const FIRST = 300;

export const Diff = memo(function Diff({ text }: { text: string }) {
  const lines = useMemo(() => text.split("\n"), [text]);
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, FIRST);
  return (
    <div className="diff">
      <pre>
        {shown.map((l, i) => {
          if (l.startsWith("@@")) return i === 0 ? null : <span key={i} className="diff__gap">⋯{"\n"}</span>;
          const kind = l[0] === "+" ? "is-added" : l[0] === "-" ? "is-removed" : undefined;
          return <span key={i} className={kind}>{l || " "}{"\n"}</span>;
        })}
      </pre>
      {shown.length < lines.length && (
        <button type="button" className="director__link" onClick={() => setAll(true)}>Show {plural(lines.length - FIRST, "more line")}</button>
      )}
    </div>
  );
});

export const Count = ({ f }: { f: { added: number; removed: number } }) => (
  <span className="count">
    {f.added > 0 && <span className="count__added">+{f.added}</span>}
    {f.removed > 0 && <span className="count__removed">−{f.removed}</span>}
  </span>
);

function FileRow({ file, root }: { file: FileChange; root: string }) {
  const [open, setOpen] = useState(false);
  const path = inside(file.path, root);
  const cut = path.lastIndexOf("/") + 1;
  return (
    <li>
      <div className="changed__row">
        <button type="button" className="changed__name" aria-expanded={open} disabled={!file.diff} onClick={() => setOpen(!open)}>
          <Icon name="chevron-right" size={11} />
          <span className="changed__path"><span>{path.slice(0, cut)}</span>{path.slice(cut)}</span>
          {file.kind !== "edit" && <span className="changed__kind">{file.kind === "add" ? "new" : "deleted"}</span>}
          <Count f={file} />
        </button>
        {file.kind !== "delete" && (
          <button type="button" className="icon-btn" aria-label={`Open ${path}`} title="Open in the editor" onClick={() => void showFile(root, file.path.startsWith("/") ? file.path : `${root}/${file.path}`)}>
            <Icon name="external" size={13} />
          </button>
        )}
      </div>
      {open && <Diff text={file.diff} />}
    </li>
  );
}

export function Changed({ turn, root }: { turn: Turn; root: string }) {
  const files = useMemo(() => filesOf(turn), [turn]);
  if (!files.length) return null;
  const sum = files.reduce((a, f) => ({ added: a.added + f.added, removed: a.removed + f.removed }), { added: 0, removed: 0 });
  return (
    <section className="changed" aria-label="Changed files">
      {/* One file says as much in its own row. */}
      {files.length > 1 && <h3>{plural(files.length, "file")} changed <Count f={sum} /></h3>}
      <ul>{files.map((f) => <FileRow key={f.path} file={f} root={root} />)}</ul>
    </section>
  );
}
