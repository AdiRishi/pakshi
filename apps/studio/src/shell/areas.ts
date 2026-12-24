import type { Session } from "@pakshi/staff";
import {
  Banknote,
  CalendarClock,
  ClipboardCheck,
  Images,
  Inbox,
  LibraryBig,
  ListChecks,
  Package,
  Store,
  Users,
  type LucideIcon,
} from "lucide-react";

import { activitySections } from "../activity/sections.ts";
import { can } from "../api.ts";

export interface Area {
  to: `/${Area["label"]}`;
  label:
    | "inbox"
    | "orders"
    | "payments"
    | "store"
    | "records"
    | "content"
    | "images"
    | "forms"
    | "activity"
    | "team";
  icon: LucideIcon;
  /** The module that a site must enable to have this area. */
  module?: "forms" | "orders" | "payments" | "commerce" | "data" | "content" | "media";
  /** Holding any one of these permissions makes the area useful. */
  any?: string[];
  /** Decides access that a module and a permission can't describe. */
  when?: (session: Session) => boolean;
}

const areas: readonly Area[] = [
  { to: "/inbox", label: "inbox", icon: Inbox, module: "forms", any: ["forms.inbox.read"] },
  {
    to: "/orders",
    label: "orders",
    icon: Package,
    module: "orders",
    any: ["orders.read", "orders.manage"],
  },
  { to: "/store", label: "store", icon: Store, module: "commerce", any: ["commerce.manage"] },
  {
    to: "/payments",
    label: "payments",
    icon: Banknote,
    module: "payments",
    any: ["payments.refund"],
  },
  {
    to: "/records",
    label: "records",
    icon: ClipboardCheck,
    module: "data",
    any: ["data.manage"],
  },
  {
    to: "/content",
    label: "content",
    icon: LibraryBig,
    module: "content",
    any: ["content.edit", "content.publish"],
  },
  {
    to: "/images",
    label: "images",
    icon: Images,
    module: "media",
    any: ["media.browse", "media.manage", "content.edit", "content.publish"],
  },
  {
    to: "/forms",
    label: "forms",
    icon: ListChecks,
    module: "forms",
    any: ["forms.edit", "forms.publish"],
  },
  {
    to: "/activity",
    label: "activity",
    icon: CalendarClock,
    when: (session) => activitySections(session).length > 0,
  },
  { to: "/team", label: "team", icon: Users, any: ["team.manage"] },
];

export function areasFor(session: Session) {
  return areas.filter(
    ({ module, any, when }) =>
      (module === undefined || session.modules.includes(module)) &&
      (any === undefined || can(session, ...any)) &&
      (when === undefined || when(session)),
  );
}
