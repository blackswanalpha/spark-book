/* sparkBook · src/studio/library/FileName.tsx
   A name that is cut in its middle: takes of one film differ at their ends. */
const END = 9;

export function FileName({ name }: { name: string }) {
  const cut = Math.max(0, name.length - END);
  return <span className="fname"><span>{name.slice(0, cut)}</span><span>{name.slice(cut)}</span></span>;
}
