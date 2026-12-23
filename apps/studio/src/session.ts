import type { Permission, Session } from "@pakshi/staff";
import { createContext, use } from "react";

const SessionContext = createContext<Session | undefined>(undefined);

export const SessionProvider = SessionContext;

export function useSession() {
  const session = use(SessionContext);
  if (!session) throw new Error("This screen needs a signed-in member.");
  return session;
}

const permissionModule = {
  "inbox.read": "forms",
  "inbox.manage": "forms",
  "inbox.delete": "forms",
  "forms.edit": "forms",
  "forms.publish": "forms",
  "content.edit": "content",
  "content.publish": "content",
  "media.manage": "media",
  "records.manage": "data",
  "commerce.manage": "commerce",
  "orders.read": "orders",
  "orders.manage": "orders",
  "payments.refund": "payments",
  "workflows.manage": "workflows",
  "team.manage": undefined,
} as const satisfies Record<Permission, string | undefined>;

/** A site only uses the permissions of the modules it enables. */
export function isUsed(session: Session, permission: Permission) {
  const module = permissionModule[permission];
  return module === undefined || session.modules.includes(module);
}
