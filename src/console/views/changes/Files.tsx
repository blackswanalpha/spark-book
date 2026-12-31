/* sparkBook · src/console/views/changes/Files.tsx · what is changed and not committed. */
import { memo, useMemo } from "react";
import { stat } from "@bridge/commands";
import type { ChangedFile, Repo } from "@bridge/console";
import { inside } from "@studio/director/words";
import { nameOf } from "@studio/kinds";
import { copy, openFile, showInFolder } from "../../does";
import { FirstRows, Row, Section } from "../../parts";
import { Folder } from "../artifacts/Folder";
import { CHANGES } from "./words";

/** Shown at once. All of them are a click away. */
const FIRST = 12;

export const Files = memo(function Files({ repo }: { repo: Repo }) {
  // What waits for the user comes first.
  const files = useMemo(() => [...repo.changed].sort((a, b) => Number(b.kind === "conflict") - Number(a.kind === "conflict")), [repo.changed]);
  if (!repo.total) return <Section title="Changed files"><p className="chg__none">Nothing changed since the last commit.</p></Section>;
  const left = repo.total - files.length;
  return (
    <Section title="Changed files" count={repo.total}>
      <FirstRows
        label="Changed files" most={FIRST} all={left > 0 ? `Show ${files.length} of ${repo.total}` : undefined}
        rest={left > 0 && <p className="chg__none">{left} more are not listed. <code>git status</code> shows them.</p>}
      >
        {files.map((f) => <File key={`${f.path} ${f.staged}`} file={f} root={repo.root} />)}
      </FirstRows>
    </Section>
  );
});

/** git names a new folder once, and not what is in it. */
async function open({ path, kind }: ChangedFile) {
  const folder = kind === "untracked" && await stat(path).then((s) => s.isDir, () => false);
  if (folder) showInFolder(path); else await openFile(path);
}

function File({ file, root }: { file: ChangedFile; root: string }) {
  const { path, kind, staged } = file;
  const { letter, name } = CHANGES[kind];
  const lead = <span className="chg__kind" data-kind={kind}>{letter}</span>;
  const folder = inside(path, root).slice(0, -nameOf(path).length);
  const title = (
    <span className="chg__path">
      <span className="visually-hidden">{name}: </span>
      {folder && <Folder path={folder} />}
      <span className="chg__name">{nameOf(path)}</span>
    </span>
  );
  // Not a button: there is nothing left to open.
  if (kind === "deleted") {
    return (
      <li className="crow1 chg__gone" title={`${name}: ${path}`}>
        <div className="crow1__main">
          <span className="crow1__lead" aria-hidden>{lead}</span>
          <span className="crow1__title">{title}</span>
          {staged && <span className="crow1__aside">Staged</span>}
        </div>
      </li>
    );
  }
  return (
    <Row
      lead={lead} title={title} aside={staged && "Staged"} onOpen={() => void open(file)} openLabel={`${name}: ${path}`}
      acts={[
        { id: "folder", label: "Show in the folder", icon: "folder", run: () => showInFolder(path) },
        { id: "copy", label: "Copy the path", icon: "copy-path", run: () => void copy(path, "the path") },
      ]}
    />
  );
}
