/* sparkBook · src/console/views/changes/Worktrees.tsx · the other folders of a repository, and how to go on in them. */
import type { Repo, SessionCard, Worktree } from "@bridge/console";
import { useShortPath } from "@shell/projects/homeDir";
import { activateProject } from "@shell/projectSession";
import { isUnder } from "@store/explorer";
import { useTerminal } from "@store/terminal";
import { inside } from "@studio/director/words";
import { nameOf } from "@studio/kinds";
import { Icon } from "@ui/Icon";
import { goOn, run } from "../../launch";
import { Row, Rows, Section } from "../../parts";
import { copy, once } from "../artifacts/does";
import { Folder } from "../artifacts/Folder";
import { lastIn, uncommitted } from "./words";

export function Worktrees({ repo, cards }: { repo: Repo; cards: readonly SessionCard[] }) {
  const short = useShortPath();
  if (!repo.worktrees.length) return null;
  const folders = [repo.root, ...repo.worktrees.map((w) => w.path)];
  return (
    <Section title="Worktrees" count={repo.worktrees.length}>
      <Rows label="Worktrees">
        {repo.worktrees.map((w) => (
          <Tree key={w.path} tree={w} where={isUnder(w.path, repo.root) ? inside(w.path, repo.root) : short(w.path)} last={lastIn(w.path, folders, cards)} />
        ))}
      </Rows>
    </Section>
  );
}

function Tree({ tree, where, last }: { tree: Worktree; where: string; last: SessionCard | null }) {
  const { path } = tree;
  const name = tree.branch ?? nameOf(path);
  const terminal = () => useTerminal.getState().openAt(path);
  return (
    <>
      <Row
        lead={<Icon name="git-branch" size={16} />} title={name} aside={uncommitted(tree)} about={<Folder path={where} />}
        onOpen={terminal} openLabel={`Open a terminal in ${path}`} buttons={3}
        acts={[
          { id: "terminal", label: "Open a terminal here", icon: "terminal", run: terminal },
          { id: "claude", label: "Start Claude Code here", icon: "robot", run: () => void once(`start ${path}`, "Could not start Claude Code", () => run({ cwd: path, name, command: "claude" })) },
          { id: "project", label: "Open as a project", icon: "app-window", run: () => void activateProject(path) },
          { id: "copy", label: "Copy the path", icon: "copy-path", run: () => void copy("path", path) },
        ]}
      />
      {last && (
        <li className="chg__last">
          <span>Last session: {last.title}</span>
          <button type="button" className="console__link" aria-label={`Resume ${last.title}`} onClick={() => void goOn(last)}>Resume</button>
        </li>
      )}
    </>
  );
}
