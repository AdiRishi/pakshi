import { forPeople } from "@repo/fields";
import { job, listing } from "@repo/module/contract";
import { choosing, defineModule, doing, Refusal } from "@repo/module/runtime";
import { pageRoutes } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { accounts } from "./contract/index.ts";
import { accountsServiceLayer } from "./directory.ts";
import { codeEmail, invitationEmail, strangerEmail } from "./emails.ts";
import { dropUnused, leavesBehind } from "./fields/left-behind.ts";
import { prepareAccounts } from "./fields/prepare.ts";
import { accountRoutes } from "./pages/account.ts";
import { codeRoutes } from "./pages/code.ts";
import { detailsRoutes } from "./pages/details.ts";
import { googleRoutes } from "./pages/google.ts";
import { linkRoutes } from "./pages/link.ts";
import type { PageServices } from "./pages/route.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { signOutRoutes } from "./pages/sign-out.ts";
import { changePerson, createPerson, invitePerson } from "./people/by-staff.ts";
import { updateAccount } from "./people/change.ts";
import { addAccount } from "./people/create.ts";
import { deleteAccount } from "./people/delete.ts";
import { findPeople } from "./people/finds.ts";
import { chooseAccounts, listAccounts, openPerson, pageOfAccounts } from "./people/list.ts";
import {
  accountSettings,
  describeRow,
  findByEmail,
  findById,
  findSignedIn,
} from "./people/rows.ts";
import { accountThing } from "./people/thing.ts";
import { currentAccountServiceLayer } from "./sessions/current-account.ts";
import { migrations } from "./tables.ts";
import { tidy } from "./tidy.ts";

const tidyJob = job("accounts.tidy", {});
const dropUnusedJob = job("accounts.drop_unused", {});

/** Refuses everything on a site without accounts, and says how to have them. */
const withAccounts =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(accountSettings, run(input));
/** The same for staff, whose refusals speak of the page and not of code. */
const forStudio = <Input, Output, E, R>(
  run: (input: Input) => Effect.Effect<Output, E | Refusal, R>,
) =>
  withAccounts((input: Input) =>
    run(input).pipe(
      Effect.catchIf(Schema.is(Refusal), (refusal) => Effect.fail(forPeople(refusal))),
    ),
  );

const shown = (row: Effect.Success<ReturnType<typeof findById>>) =>
  row ? describeRow(row) : Effect.succeed(null);

/** The people who sign in on the website. */
export const accountsModule = defineModule(accounts, {
  migrations,
  handlers: {
    current: withAccounts(() => Effect.flatMap(findSignedIn, shown)),
    get: withAccounts(({ by }) =>
      Effect.flatMap("id" in by ? findById(by.id) : findByEmail(by.email), shown),
    ),
    page: withAccounts(pageOfAccounts),
    add: withAccounts(addAccount),
    update: withAccounts(({ id, changes }) =>
      Effect.flatMap(updateAccount(id, changes), describeRow),
    ),
    list: forStudio(listAccounts),
    open: forStudio(openPerson),
    create: forStudio(createPerson),
    change: forStudio(changePerson),
    invite: forStudio(invitePerson),
    delete: forStudio(({ id }) => deleteAccount(id)),
  },
  finds: findPeople,
  chooses: {
    "accounts.list": choosing(Schema.Struct(listing), chooseAccounts),
  },
  backup: { without: ["accounts_sessions", "accounts_sign_ins"] },
  things: { account: accountThing },
  jobs: [doing(tidyJob, () => tidy), doing(dropUnusedJob, () => dropUnused)],
  prepare: prepareAccounts,
  leavesBehind,
  emails: [codeEmail, strangerEmail, invitationEmail],
  schedules: ({ accounts: hasAccounts, timeZone }) => [
    ...(hasAccounts
      ? [
          {
            name: tidyJob._tag,
            job: tidyJob._tag,
            payload: {},
            cron: "41 * * * *",
            timeZone: "UTC",
          },
        ]
      : []),
    // After `data.tidy`, which forgets old releases, and also for a site that no longer has accounts.
    {
      name: dropUnusedJob._tag,
      job: dropUnusedJob._tag,
      payload: {},
      cron: "50 3 * * *",
      timeZone,
    },
  ],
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
  ...signOutRoutes,
  ...accountRoutes,
]);
