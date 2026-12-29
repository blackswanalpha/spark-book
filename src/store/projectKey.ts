/* ============================================================
   sparkBook · src/store/projectKey.ts
   The id of the "no folder" project: files opened without a folder
   root. Every per-project store starts out on it. It has its own
   module because the document and terminal stores need it and the
   projects store, which owns project identity, imports from both.
   ============================================================ */
export const LOOSE_ID = "(no folder)";
