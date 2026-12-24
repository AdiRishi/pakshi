import type { Session } from "@pakshi/staff";

const sections = [
  {
    to: "/activity/jobs",
    label: "jobs",
    open: ({ permissions }: Session) => permissions.includes("jobs.read"),
  },
  {
    to: "/activity/workflows",
    label: "workflows",
    open: ({ modules, permissions }: Session) =>
      permissions.includes("workflows.manage") && modules.includes("workflows"),
  },
] as const;

export type ActivitySection = (typeof sections)[number];

export function activitySections(session: Session) {
  return sections.filter(({ open }) => open(session));
}
