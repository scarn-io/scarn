export const WORK_ITEM_ACTIVITY_KINDS = ["automation"] as const;

export type WorkItemActivityKind = (typeof WORK_ITEM_ACTIVITY_KINDS)[number];
