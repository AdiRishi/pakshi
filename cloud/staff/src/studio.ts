import { memberAllows } from "@repo/staff-directory";

import { staffAccess } from "./access.ts";

/** Whether an account's role lets it into the project's Studio. */
export function projectAccess(db: D1Database, project: string) {
  return (account: string, joining?: boolean) => staffAccess(db, project, account, joining);
}

/** Whether somebody who started a job still has the permission that it needs. */
export function staffCheck(db: D1Database, project: string) {
  return async (member: string, permission: string) =>
    // Only a standalone site's own operator token acts as "operator".
    member !== "operator" &&
    memberAllows(db, project, member, permission, projectAccess(db, project));
}
export type StaffCheck = ReturnType<typeof staffCheck>;
