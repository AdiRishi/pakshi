import type { Permission, Session } from "@pakshi/staff";
import {
  Banknote,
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
    | "team";
  icon: LucideIcon;
  /** The module that a site must enable to have this area. */
  module?: "forms" | "orders" | "payments" | "commerce" | "data" | "content" | "media";
  /** Holding any one of these permissions makes the area useful. */
  any: Permission[];
}

const areas: readonly Area[] = [
  { to: "/inbox", label: "inbox", icon: Inbox, module: "forms", any: ["inbox.read"] },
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
    any: ["records.manage"],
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
    any: ["media.manage", "content.edit", "content.publish"],
  },
  {
    to: "/forms",
    label: "forms",
    icon: ListChecks,
    module: "forms",
    any: ["forms.edit", "forms.publish"],
  },
  { to: "/team", label: "team", icon: Users, any: ["team.manage"] },
];

export function areasFor(session: Session) {
  return areas.filter(
    ({ module, any }) =>
      (module === undefined || session.modules.includes(module)) && can(session, ...any),
  );
}
