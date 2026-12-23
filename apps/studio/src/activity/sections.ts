import type { Session } from "@pakshi/staff";

const sections = [
  {
    to: "/activity/jobs",
    label: "jobs",
    // Only the site's owner can read and start jobs. No permission grants it to a member.
    open: ({ modules, owner }: Session) => owner && modules.includes("jobs:report"),
  },
  {
    to: "/activity/workflows",
    label: "workflows",
    open: ({ modules, permissions }: Session) =>
      permissions.includes("workflows.manage") && modules.includes("workflows:list"),
  },
] as const;

export type ActivitySection = (typeof sections)[number];

/** A Runtime that can't report an activity leaves its capability out of the session. */
export function activitySections(session: Session) {
  return sections.filter(({ open }) => open(session));
}
