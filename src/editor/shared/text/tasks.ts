/* ============================================================
   sparkBook · src/editor/shared/text/tasks.ts
   ============================================================ */

/** What makes a list item a task, at the start of its first paragraph. The
    box may stand alone: that is a task somebody is about to write. */
export const TASK = /^\[([ xX])\](?:[ \t\n]+|$)/;
