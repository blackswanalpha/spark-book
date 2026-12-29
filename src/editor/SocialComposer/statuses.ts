import type { DropdownEntry } from "@ui/Dropdown";
import { POST_STATUSES, type PostStatus } from "@/content/post";

export const STATUS_LABEL: Record<PostStatus, string> = {
  draft: "Draft", ready: "Ready", scheduled: "Scheduled", posted: "Posted",
};

export const STATUS_ICON: Record<PostStatus, string> = {
  draft: "pencil", ready: "checklist", scheduled: "timer", posted: "done",
};

/** The statuses as a menu, with a check on the current one. */
export const statusEntries = (current: PostStatus, verb = ""): DropdownEntry[] =>
  POST_STATUSES.map((s) => ({ id: s, label: verb ? `${verb} ${STATUS_LABEL[s]}` : STATUS_LABEL[s], icon: s === current ? "check" : STATUS_ICON[s] }));
