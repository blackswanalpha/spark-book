import { CodeEditor } from "@editor/CodeEditor";

export function SocialComposer({ docId }: { docId: string }) {
  return <CodeEditor docId={docId} />;
}
