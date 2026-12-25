import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";

import type { Browser } from "./browser/browser.ts";
import { SignInCalls, StaffCalls } from "./contract/index.ts";
import { confirm, connect, disconnect, renewRecoveryCodes } from "./own/authenticator.ts";
import { changePassword, chooseLanguage, me, saveSettings, signOut } from "./own/settings.ts";
import {
  forgotPassword,
  linkForColleague,
  readPasswordLink,
  setPassword,
} from "./sign-in/new-password.ts";
import { finish, start } from "./sign-in/sign-in.ts";
import { acceptInvitation, cancelInvitation, invite, readInvitation } from "./team/invitations.ts";
import type { Member } from "./team/member.ts";
import { changeRole, list, remove } from "./team/team.ts";

/** `requests.ts` provides these two for each request. */
class FromBrowser extends RpcMiddleware.Service<FromBrowser, { provides: Browser }>()(
  "@repo/staff/FromBrowser",
) {}
class FromMember extends RpcMiddleware.Service<FromMember, { provides: Member }>()(
  "@repo/staff/FromMember",
) {}

const signInCalls = SignInCalls.middleware(FromBrowser).toLayer({
  "sign_in.read_site": () => Effect.map(Call, ({ release }) => ({ name: release.definition.name })),
  "sign_in.start": start,
  "sign_in.finish": finish,
  "sign_in.forgot_password": forgotPassword,
  "sign_in.read_invitation": readInvitation,
  "sign_in.accept_invitation": acceptInvitation,
  "sign_in.read_password_link": readPasswordLink,
  "sign_in.set_password": setPassword,
});

const staffCalls = StaffCalls.middleware(FromBrowser)
  .middleware(FromMember)
  .toLayer({
    "staff.me": () => me,
    "staff.sign_out": () => signOut,
    "staff.save_settings": saveSettings,
    "staff.choose_language": chooseLanguage,
    "staff.change_password": changePassword,
    "staff.connect_authenticator": connect,
    "staff.confirm_authenticator": confirm,
    "staff.disconnect_authenticator": disconnect,
    "staff.renew_recovery_codes": renewRecoveryCodes,
    "staff.list": () => list,
    "staff.invite": invite,
    "staff.cancel_invitation": cancelInvitation,
    "staff.change_role": changeRole,
    "staff.remove": remove,
    "staff.make_password_link": linkForColleague,
  });

export const callHandlers = Layer.mergeAll(signInCalls, staffCalls);
