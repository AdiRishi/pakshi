import type { Project } from "@repo/cloud-contract";
import { memberAllows } from "@repo/staff-directory";

import { staffAccess } from "./access.ts";

const staffGrants = [
  "jobs.read",
  "auth.read",
  "forms.inbox.read",
  "forms.inbox.manage",
  "forms.edit",
  "forms.publish",
  "content.edit",
  "content.publish",
  "media.manage",
];
const ownerGrants = [
  "jobs.manage",
  "auth.manage",
  "auth.delete",
  "auth.visitors",
  // The test inbox holds sign-in codes.
  "email.test",
  ...staffGrants,
  "forms.inbox.delete",
  "workflows.manage",
];

/** What an operator may do in a project's Studio. */
export function operatorGrants({ owner, grants }: Project, operator: string): readonly string[] {
  if (operator === owner) return ownerGrants;
  const helps = grants.some((grant) => grant.operator === operator && grant.role === "staff");
  return helps ? staffGrants : [];
}

interface Bindings {
  readonly STAFF_DB: D1Database;
  readonly CLOUD_ACCOUNTS?: boolean;
}

/** Whether a member's Cloud account still has a part in the project. */
export function projectAccess({ STAFF_DB, CLOUD_ACCOUNTS }: Bindings, project: string) {
  if (CLOUD_ACCOUNTS === true) return (account: string) => staffAccess(STAFF_DB, project, account);
}

/** Answers for team members and for the operators who can open this project's Studio. */
export function staffCheck(env: Bindings, project: Project) {
  return async (member: string, permission: string) => {
    if (member.startsWith("operator:"))
      return operatorGrants(project, member.slice("operator:".length)).includes(permission);
    // Only a standalone site's own operator token acts as "operator".
    return (
      member !== "operator" &&
      memberAllows(
        env.STAFF_DB,
        "production:" + project.project,
        member,
        permission,
        projectAccess(env, project.project),
      )
    );
  };
}
export type StaffCheck = ReturnType<typeof staffCheck>;
