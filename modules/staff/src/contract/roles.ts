import type { Area } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

export const roles = ["owner", "manager", "editor", "helper"] as const;
export const Role = Schema.Literals(roles);
export type Role = typeof Role.Type;

/** What each role can do. There are no other permissions. */
export const areasOf: Readonly<Record<Role, readonly Area[]>> = {
  owner: ["content", "records", "money", "team", "settings"],
  manager: ["content", "records", "money"],
  editor: ["content"],
  /** Records include what visitors send with a form. */
  helper: ["records"],
};
