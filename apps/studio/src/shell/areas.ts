import type { Permission } from "@pakshi/staff";
import { Inbox, ListChecks, Users, type LucideIcon } from "lucide-react";

interface Area {
  to: "/inbox" | "/forms" | "/team";
  label: "inbox" | "forms" | "team";
  icon: LucideIcon;
  /** Holding any one of these permissions makes the area useful. */
  any: Permission[];
}

export const areas: readonly Area[] = [
  { to: "/inbox", label: "inbox", icon: Inbox, any: ["inbox.read"] },
  { to: "/forms", label: "forms", icon: ListChecks, any: ["forms.edit", "forms.publish"] },
  { to: "/team", label: "team", icon: Users, any: ["team.manage"] },
];
