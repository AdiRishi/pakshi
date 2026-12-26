import { job } from "@repo/module/contract";
import { defineModule, doing, type SiteStorage } from "@repo/module/runtime";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Browsers } from "./browser/browser.ts";
import { cleanUp } from "./clean-up.ts";
import { team } from "./contract/index.ts";
import { colleagueEmail, guessedEmail, ownerEmail, passwordEmail } from "./emails.ts";
import { linkForColleague } from "./sign-in/new-password.ts";
import { Signatures } from "./signatures.ts";
import { migrations } from "./tables.ts";
import { deleteRole, listRoles, saveRole } from "./team/change-roles.ts";
import { findColleagues } from "./team/finds.ts";
import { cancelInvitation, invite } from "./team/invitations.ts";
import { findLostPermissions, forgetPermissions } from "./team/lost.ts";
import { changeRole, list, remove } from "./team/team.ts";
import { memberThing, roleThing } from "./team/things.ts";

const cleanUpJob = job("staff.clean_up", {});

/** The people who work in Studio, and what each of them may do. */
export const staffModule = defineModule(team, {
  migrations,
  backup: {
    without: [
      "staff_sessions",
      "staff_verifications",
      "staff_password_links",
      "staff_code_attempts",
      "staff_used_codes",
      "staff_work",
      "staff_work_items",
    ],
    // The key locks the secrets of authenticator apps. Staff keep their passwords.
    withoutKey: [
      `DELETE FROM staff_authenticators`,
      `UPDATE staff_users SET twoFactorEnabled = 0 WHERE twoFactorEnabled = 1`,
    ],
  },
  goesLive: forgetPermissions,
  finds: findColleagues,
  attention: findLostPermissions,
  emails: [colleagueEmail, passwordEmail, guessedEmail, ownerEmail],
  handlers: {
    list: () => list,
    invite,
    cancel_invitation: cancelInvitation,
    change_role: changeRole,
    remove,
    make_password_link: linkForColleague,
    roles: () => listRoles,
    save_role: saveRole,
    delete_role: deleteRole,
  },
  things: { member: memberThing, role: roleThing },
  jobs: [doing(cleanUpJob, () => cleanUp)],
  schedules: () => [
    {
      name: cleanUpJob._tag,
      job: cleanUpJob._tag,
      payload: {},
      cron: "41 * * * *",
      timeZone: "UTC",
    },
  ],
});

export interface StaffOptions {
  readonly storage: SiteStorage;
  /** Signs what browsers keep and locks the secrets of authenticator apps. It must never change. */
  readonly secret: Redacted.Redacted;
}

/** What the two doors of Studio need to know a browser. */
export const staffLayer = ({ storage, secret: shared }: StaffOptions) => {
  // The files module has the same key. Another text makes another key, so nothing signed there is
  // valid here.
  const secret = `pakshi staff ${Redacted.value(shared)}`;
  return Layer.mergeAll(Browsers.layer({ storage, secret }), Signatures.layer(secret));
};
