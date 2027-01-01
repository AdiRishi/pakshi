import { Call, defineModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { own, signIn, views } from "./contract/index.ts";
import { confirm, connect, disconnect, renewRecoveryCodes } from "./own/authenticator.ts";
import {
  changePassword,
  chooseLanguage,
  me,
  recoveryOptions,
  saveSettings,
  signOut,
} from "./own/settings.ts";
import { forgotPassword, readPasswordLink, setPassword } from "./sign-in/new-password.ts";
import { finish, start } from "./sign-in/sign-in.ts";
import {
  readSuccession,
  prepareSuccessor,
  confirmSuccessor,
  acceptSuccession,
} from "./sign-in/successor.ts";
import { acceptInvitation, readInvitation } from "./team/invitations.ts";
import { objectToSuccession } from "./team/succession.ts";
import { deleteView, listViews, saveView } from "./views/views.ts";

/*
 * These need the browser that asks, or what the door knows, and only the two doors in `requests.ts`
 * have that. So they aren't in the module that the Runtime lists, where the site's code could ask for
 * them too.
 */

export const signInOperations = defineModule(signIn, {
  migrations: [],
  handlers: {
    read_site: () => Effect.map(Call, ({ release }) => ({ name: release.definition.name })),
    start,
    finish,
    forgot_password: forgotPassword,
    read_succession: readSuccession,
    prepare_successor: prepareSuccessor,
    confirm_successor: confirmSuccessor,
    accept_succession: acceptSuccession,
    read_invitation: readInvitation,
    accept_invitation: acceptInvitation,
    read_password_link: readPasswordLink,
    set_password: setPassword,
  },
}).operations;

export const ownOperations = defineModule(own, {
  migrations: [],
  handlers: {
    me: () => me,
    object_to_succession: objectToSuccession,
    recovery_options: () => recoveryOptions,
    sign_out: () => signOut,
    save_settings: saveSettings,
    choose_language: chooseLanguage,
    change_password: changePassword,
    connect_authenticator: connect,
    confirm_authenticator: confirm,
    disconnect_authenticator: disconnect,
    renew_recovery_codes: renewRecoveryCodes,
  },
}).operations;

export const viewOperations = defineModule(views, {
  migrations: [],
  handlers: { views: listViews, save_view: saveView, delete_view: deleteView },
}).operations;
