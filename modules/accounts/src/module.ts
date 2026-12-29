import { forPeople } from "@repo/fields";
import { job } from "@repo/module/contract";
import { choosing, defineModule, doing, nightly, Refusal } from "@repo/module/runtime";
import { pageRoutes } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { accounts, groups, PeopleAsked } from "./contract/index.ts";
import { CurrentAccount } from "./current-account.ts";
import { accountsServiceLayer } from "./directory.ts";
import {
  codeEmail,
  givenAddressEmail,
  invitationEmail,
  newAddressEmail,
  passkeyEmail,
  replacedAddressEmail,
  replacedByStaffEmail,
  strangerEmail,
} from "./emails.ts";
import { dropUnused, leavesBehind } from "./fields/left-behind.ts";
import { prepareAccounts } from "./fields/prepare.ts";
import { accountRoutes } from "./pages/account.ts";
import { codeRoutes } from "./pages/code.ts";
import { detailsRoutes } from "./pages/details.ts";
import { googleRoutes } from "./pages/google.ts";
import { linkRoutes } from "./pages/link.ts";
import { newAddressRoutes } from "./pages/new-address.ts";
import { passkeyRoutes } from "./pages/passkey.ts";
import type { PageServices } from "./pages/route.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { signOutRoutes } from "./pages/sign-out.ts";
import { deleteUser, syncUser } from "./people/app-user.ts";
import { blockPerson, unblockPerson } from "./people/block.ts";
import { addAccount, saveOwnAccount, updateAccount } from "./people/by-site.ts";
import { changeAddress, changePerson, createPerson, invitePerson } from "./people/by-staff.ts";
import { copyPerson } from "./people/copy.ts";
import { deleteAccount, rememberErasure, rememberJob } from "./people/delete.ts";
import { findOrAdd } from "./people/find-or-add.ts";
import { findPeople } from "./people/finds.ts";
import {
  changeGroups,
  createGroup,
  deleteGroup,
  groupsOfPeople,
  groupThing,
  joinGroup,
  leaveGroup,
  listGroups,
  memberThing,
  membershipsThing,
  renameGroup,
} from "./people/groups.ts";
import { chooseAccounts, listAccounts, openPerson, pageOfAccounts } from "./people/list.ts";
import {
  accountSettings,
  describeOwn,
  describeRow,
  findAccount,
  findAccountByEmail,
  findCurrentAccount,
  findUser,
  pakshiSignIn,
} from "./people/rows.ts";
import { accountThing, emailThing } from "./people/thing.ts";
import { currentAccountServiceLayer } from "./sessions/current-account.ts";
import { endAllSessions, endSession, whoIsThere } from "./sessions/sessions.ts";
import {
  checkCode,
  goToGoogleFrom,
  openSignIn,
  ownPasskeys,
  sendCodeTo,
} from "./sign-in/by-visitor.ts";
import { lateCodeJob, sendLateCode } from "./sign-in/code.ts";
import { findManyCodes } from "./sign-in/many-codes.ts";
import { removePasskey } from "./sign-in/passkeys.ts";
import { migrations } from "./tables.ts";
import { tidy } from "./tidy.ts";

const tidyJob = job("accounts.tidy", {});
const dropUnusedJob = job("accounts.drop_unused", {});

/** Refuses everything on a site without accounts, and says how to have them. */
const withAccounts =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(accountSettings, run(input));
/** For staff, whose refusals speak of the page and not of code. A shop has people without accounts. */
const forStudio =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E | Refusal, R>) =>
  (input: Input) =>
    run(input).pipe(
      Effect.catchIf(Schema.is(Refusal), (refusal) => Effect.fail(forPeople(refusal))),
    );

const withSignIn =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(pakshiSignIn, run(input));

const shown = (row: Effect.Success<ReturnType<typeof findAccount>>) =>
  row ? describeRow(row) : Effect.succeed(null);

/** The people whom the site knows, and their accounts. */
export const accountsModule = defineModule(accounts, {
  migrations,
  handlers: {
    current: withAccounts(() =>
      Effect.flatMap(findCurrentAccount, (row) => (row ? describeOwn(row) : Effect.succeed(null))),
    ),
    open_sign_in: withSignIn(openSignIn),
    send_code: withSignIn(sendCodeTo),
    check_code: withSignIn(checkCode),
    go_to_google: withSignIn(goToGoogleFrom),
    sign_out: withSignIn(({ everywhere }) =>
      Effect.flatMap(everywhere ? whoIsThere : Effect.succeed(null), (id) =>
        id === null ? endSession : endAllSessions(id),
      ),
    ),
    list_passkeys: withSignIn(ownPasskeys),
    remove_passkey: withSignIn(({ id }) =>
      Effect.flatMap(CurrentAccount, ({ require }) =>
        Effect.flatMap(require, (account) => removePasskey(account, id)),
      ),
    ),
    save: withAccounts(saveOwnAccount),
    get: withAccounts(({ by }) =>
      Effect.flatMap(
        "id" in by
          ? findAccount(by.id)
          : "userId" in by
            ? findUser(by.userId)
            : findAccountByEmail(by.email),
        shown,
      ),
    ),
    sync: (user) => Effect.flatMap(syncUser(user), describeRow),
    delete_user: deleteUser,
    page: withAccounts(pageOfAccounts),
    add: withSignIn(withAccounts(addAccount)),
    update: withAccounts(updateAccount),
    list: forStudio(listAccounts),
    open: forStudio(openPerson),
    copy: forStudio(copyPerson),
    create: withSignIn(forStudio(createPerson)),
    change: forStudio(changePerson),
    change_address: withSignIn(forStudio(withAccounts(changeAddress))),
    invite: withSignIn(forStudio(withAccounts(invitePerson))),
    block: withSignIn(forStudio(withAccounts(blockPerson))),
    unblock: withSignIn(forStudio(withAccounts(unblockPerson))),
    delete: forStudio(({ id, version }) => deleteAccount(id, version)),
    find_or_add: findOrAdd,
  },
  finds: findPeople,
  chooses: {
    "accounts.list": choosing(PeopleAsked, chooseAccounts),
  },
  backup: {
    // Otherwise a restore brings back the passkey of a lost phone that somebody had deleted.
    without: [
      "accounts_sessions",
      "accounts_codes",
      "accounts_passkeys",
      "accounts_places",
      "accounts_open_codes",
    ],
    withoutKey: ["DELETE FROM accounts_codes"],
  },
  things: { account: accountThing, sent_email: emailThing },
  jobs: [
    doing(rememberJob, rememberErasure),
    doing(tidyJob, () => tidy),
    doing(dropUnusedJob, () => dropUnused),
    doing(lateCodeJob, sendLateCode),
  ],
  attention: findManyCodes,
  prepare: prepareAccounts,
  leavesBehind,
  emails: [
    codeEmail,
    strangerEmail,
    invitationEmail,
    newAddressEmail,
    passkeyEmail,
    replacedAddressEmail,
    replacedByStaffEmail,
    givenAddressEmail,
  ],
  schedules: (site) => [
    ...(site.accounts ? [nightly(tidyJob, site)] : []),
    // Also for a site that no longer has accounts. What an earlier release needed goes with that
    // release, which can be a night later.
    nightly(dropUnusedJob, site),
  ],
});

/** What staff sort people into. It has no tables of its own, because a person takes their part along. */
export const groupsModule = defineModule(groups, {
  migrations: [],
  texts: "accounts.staff",
  handlers: {
    list: listGroups,
    of: ({ id }) => Effect.map(groupsOfPeople([id]), (of) => of(id)),
    create: createGroup,
    rename: renameGroup,
    delete: deleteGroup,
    change: changeGroups,
    join: joinGroup,
    leave: leaveGroup,
  },
  things: { group: groupThing, group_member: memberThing, memberships: membershipsThing },
});

/** `CurrentAccount` and `Accounts`, for the modules that this one needs something from as well. */
export const signedInLayer = Layer.mergeAll(currentAccountServiceLayer, accountsServiceLayer);

/** Signing in and out, and the visitor's own account. They also need the `Call` of each request. */
export const accountPages = pageRoutes<PageServices>([
  ...signInRoutes,
  ...codeRoutes,
  ...detailsRoutes,
  ...googleRoutes,
  ...linkRoutes,
  ...passkeyRoutes,
  ...signOutRoutes,
  ...accountRoutes,
  ...newAddressRoutes,
]);
