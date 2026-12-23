import type { Permission, Session } from "@pakshi/staff";
import { Inbox, LibraryBig, ListChecks, Users, type LucideIcon } from "lucide-react";

import { can } from "../api.ts";
import { isUsed } from "../session.ts";

export interface Area {
  to: "/inbox" | "/content" | "/forms" | "/team";
  label: "inbox" | "content" | "forms" | "team";
  icon: LucideIcon;
  /** Holding any one of these permissions makes the area useful. */
  any: Permission[];
}

const areas: readonly Area[] = [
  { to: "/inbox", label: "inbox", icon: Inbox, any: ["inbox.read"] },
  {
    to: "/content",
    label: "content",
    icon: LibraryBig,
    any: ["content.edit", "content.publish"],
  },
  { to: "/forms", label: "forms", icon: ListChecks, any: ["forms.edit", "forms.publish"] },
  { to: "/team", label: "team", icon: Users, any: ["team.manage"] },
];

export function areasFor(session: Session) {
  return areas.filter(({ any }) =>
    any.some((permission) => isUsed(session, permission) && can(session, permission)),
  );
}
