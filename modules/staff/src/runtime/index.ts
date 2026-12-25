import type { Module } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { StaffCalls } from "../contract/index.ts";
import { Browsers } from "./browser/browser.ts";
import { callHandlers } from "./calls.ts";
import { cleanUp } from "./clean-up.ts";
import { Signatures } from "./signatures.ts";
import { migrations } from "./tables.ts";

export { signInDeveloper } from "./developer.ts";
export { answerSignIn, answerStaff } from "./requests.ts";
export { staffAddresses } from "./staff-addresses.ts";
export { linkForOwner } from "./team/link-for-owner.ts";
export { readStaff } from "./team/member.ts";

const StaffJobs = calls(call("staff.clean_up", { input: {}, output: Schema.Void }));

export const staffModule: Module = {
  id: "staff",
  migrations,
  backup: {
    without: ["staff_sessions", "staff_verifications", "staff_password_links", "staff_attempts"],
    // The key locks the secrets of authenticator apps. Staff keep their passwords.
    withoutKey: [
      `DELETE FROM staff_authenticators`,
      `UPDATE staff_users SET twoFactorEnabled = 0 WHERE twoFactorEnabled = 1`,
    ],
  },
  staff: StaffCalls,
  jobs: StaffJobs,
  schedules: () => [
    {
      name: "staff.clean_up",
      job: "staff.clean_up",
      payload: {},
      cron: "41 * * * *",
      timeZone: "UTC",
    },
  ],
};

export interface StaffOptions {
  readonly db: D1Database;
  /** Signs what browsers keep and locks the secrets of authenticator apps. It must never change. */
  readonly secret: Redacted.Redacted;
}

/** Needs `Email`. `staffAddresses` is apart from it, because the email module needs that one. */
export const staffLayer = ({ db, secret: shared }: StaffOptions) => {
  // The files module has the same key. Another text makes another key, so nothing signed there is
  // valid here.
  const secret = `pakshi staff ${Redacted.value(shared)}`;
  return Layer.mergeAll(
    callHandlers,
    StaffJobs.toLayer({ "staff.clean_up": () => Effect.orDie(cleanUp) }),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Browsers.layer({ db, secret }), Signatures.layer(secret))),
  );
};
