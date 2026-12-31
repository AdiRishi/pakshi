import type { Permission } from "@repo/definition";

/**
 * Everything that asks for a code from the authenticator app each time, with the permission that lets
 * somebody do it. "any staff" is for one's own account. An operation stands here by its name, and a
 * permission for every operation that needs it.
 */
const asking: ReadonlyMap<string, Permission | "any staff"> = new Map([
  ["payments.refund", "payments.refund"],
  // It issues tax documents.
  ["money.correct_invoice", "payments.record"],
  ["orders.correct_invoice", "orders.edit"],
  ["staff.change_role", "staff.edit"],
  ["staff.remove", "staff.edit"],
  ["staff.replace", "staff.edit"],
  ["staff.save_assignments", "staff.edit"],
  ["staff.approve_scope", "staff.edit"],
  ["staff.save_role", "staff.edit"],
  ["staff.delete_role", "staff.edit"],
  // Not a name of an operation, but what `staff.invite` does for this one role.
  ["staff.invite_owner", "staff.edit"],
  // It opens the account of a colleague.
  ["staff.make_password_link", "staff.edit"],
  // Whoever has the new address can sign in as this person.
  ["accounts.change_address", "people.edit"],
  // An owner without the app would lock themselves out.
  ["staff.require_app", "staff.edit"],
  ["staff.disconnect_authenticator", "any staff"],
  ["staff.renew_recovery_codes", "any staff"],
]);

/** Whether this operation, or whatever needs this permission, asks for a code. */
export const asksForCode = (name: string) => asking.has(name);

/** Whether something that these permissions allow asks for a code. */
export const needsAuthenticator = (permissions: readonly Permission[]) =>
  [...asking.values()].some((one) => one !== "any staff" && permissions.includes(one));
