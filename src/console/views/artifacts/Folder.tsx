/* sparkBook · src/console/views/artifacts/Folder.tsx
   A folder that is cut at its left end, since the right end tells folders apart. */
import "./Folder.css";

export const Folder = ({ path }: { path: string }) => <span className="cfolder"><bdi dir="ltr">{path}</bdi></span>;
