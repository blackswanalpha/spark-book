/* sparkBook · src/lib/notShown.ts */

/** Says in words why a file is not shown. */
export class NotShown extends Error {
  /** `into` is a copy that would be, such as "a PDF". */
  constructor(message: string, readonly into?: string) { super(message); }
}
