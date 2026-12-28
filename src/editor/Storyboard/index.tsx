import { CodeEditor } from "@editor/CodeEditor";

export function Storyboard({ docId }: { docId: string }) {
  return <CodeEditor docId={docId} />;
}
