import { job } from "@repo/module/contract";
import { defineModule, deriveKey, doing, nightly, type SiteStorage } from "@repo/module/runtime";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Browsers } from "./browser/browser.ts";
import { cleanUp } from "./clean-up.ts";
import { team } from "./contract/index.ts";
import {
  colleagueEmail,
  guessedEmail,
  ownerEmail,
  passwordEmail,
  passwordResetEmail,
  recoveredEmail,
  recoveryEmail,
  successorEmail,
} from "./emails.ts";
import { linkForColleague } from "./sign-in/new-password.ts";
import { Signatures } from "./signatures.ts";
import { migrations } from "./tables.ts";
import { requireApp } from "./team/app-required.ts";
import { listAssignments, saveAssignments } from "./team/assignments.ts";
import { deleteRole, listRoles, saveRole } from "./team/change-roles.ts";
import { findColleagues } from "./team/finds.ts";
import { staffScopeRemarks } from "./team/impact.ts";
import { cancelInvitation, invite, replace } from "./team/invitations.ts";
import { findRoleProblems, forgetPermissions } from "./team/lost.ts";
import { approveScope, scopeReview } from "./team/review.ts";
import { changeRole, list, remove } from "./team/team.ts";
import { assignmentThing, memberThing, roleThing } from "./team/things.ts";
import { usage } from "./team/usage.ts";

const cleanUpJob = job("staff.clean_up", {});

/** The people who work in Studio, and what each of them may do. */
export const staffModule = defineModule(team, {
  migrations,
  backup: {
    without: [
      "staff_recovery_proofs",
      "staff_recovery",
      "staff_successors",
      "staff_succession",
      "staff_departed_owners",
      "staff_sessions",
      "staff_verifications",
      "staff_password_links",
      "staff_code_attempts",
      "staff_used_codes",
      "staff_module_actions",
      "staff_scope_reviews",
    ],
    // The source check still needs each invitation ID and role.
    afterwards: ["UPDATE staff_invitations SET expires_at = 0, token_hash = NULL"],
    // The key locks the secrets of authenticator apps. Staff keep their passwords.
    withoutKey: [
      `DELETE FROM staff_recovery_proofs`,
      `DELETE FROM staff_succession`,
      `DELETE FROM staff_authenticators`,
      `UPDATE staff_users SET twoFactorEnabled = 0 WHERE twoFactorEnabled = 1`,
    ],
  },
  goesLive: forgetPermissions,
  remarks: staffScopeRemarks,
  finds: findColleagues,
  attention: findRoleProblems,
  emails: [
    colleagueEmail,
    passwordEmail,
    passwordResetEmail,
    guessedEmail,
    ownerEmail,
    recoveryEmail,
    recoveredEmail,
    successorEmail,
  ],
  handlers: {
    list: () => list,
    usage,
    invite,
    replace,
    require_app: requireApp,
    cancel_invitation: cancelInvitation,
    assignments: listAssignments,
    save_assignments: saveAssignments,
    scope_review: scopeReview,
    approve_scope: approveScope,
    change_role: changeRole,
    remove,
    make_password_link: linkForColleague,
    roles: () => listRoles,
    save_role: saveRole,
    delete_role: deleteRole,
  },
  things: { assignments: assignmentThing, member: memberThing, role: roleThing },
  jobs: [doing(cleanUpJob, () => cleanUp)],
  schedules: (site) => [nightly(cleanUpJob, site)],
});

export interface StaffOptions {
  readonly storage: SiteStorage;
  /** Signs what browsers keep and locks the secrets of authenticator apps. */
  readonly secret: Redacted.Redacted;
}

/** What the two doors of Studio need to know a browser. */
export const staffLayer = ({ storage, secret: whole }: StaffOptions) => {
  const secret = Redacted.value(deriveKey(whole, "staff"));
  return Layer.mergeAll(Browsers.layer({ storage, secret }), Signatures.layer(secret));
};
