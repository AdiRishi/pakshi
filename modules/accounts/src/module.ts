import { listing } from "@repo/module/contract";
import { choosing, type Database, type Module, type Site } from "@repo/module/runtime";
import { pageRoutes } from "@repo/pages";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  AccountsJobs,
  accountsCallsLayer,
  accountsJobsLayer,
  accountsStaffLayer,
  dropUnusedJob,
  tidyJob,
} from "./calls.ts";
import { AccountsCalls, AccountsStaffCalls, LimitCalls } from "./contract/index.ts";
import { accountsServiceLayer } from "./directory.ts";
import { codeEmail, invitationEmail, strangerEmail } from "./emails.ts";
import { leavesBehind } from "./fields/left-behind.ts";
import { prepareAccounts } from "./fields/prepare.ts";
import { accountRoutes } from "./pages/account.ts";
import { codeRoutes } from "./pages/code.ts";
import { detailsRoutes } from "./pages/details.ts";
import { googleRoutes } from "./pages/google.ts";
import { linkRoutes } from "./pages/link.ts";
import type { PageServices } from "./pages/route.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { signOutRoutes } from "./pages/sign-out.ts";
import { findPeople } from "./people/finds.ts";
import { chooseAccounts } from "./people/list.ts";
import { accountThing, emailThing } from "./people/thing.ts";
import { rateLimitLayer } from "./rate-limit.ts";
import { currentAccountServiceLayer } from "./sessions/current-account.ts";
import { migrations } from "./tables.ts";

export const accountsModule: Module<Database | Site> = {
  id: "accounts",
  migrations,
  finds: findPeople,
  chooses: {
    "accounts.list": choosing(Schema.Struct(listing), chooseAccounts),
  },
  backup: { without: ["accounts_sessions", "accounts_sign_ins"] },
  calls: AccountsCalls.merge(LimitCalls),
  staff: AccountsStaffCalls,
  things: { account: accountThing, sent_email: emailThing },
  jobs: AccountsJobs,
  prepare: prepareAccounts,
  leavesBehind,
  emails: [codeEmail, strangerEmail, invitationEmail],
  schedules: ({ accounts, timeZone }) => [
    ...(accounts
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
};

/** `CurrentAccount` and `Accounts`, for the modules that this one needs something from as well. */
export const signedInLayer = Layer.mergeAll(currentAccountServiceLayer, accountsServiceLayer);

/** The calls and jobs. They need `AccountDeletion`. */
export const accountsLayer = Layer.mergeAll(
  accountsCallsLayer,
  accountsStaffLayer,
  accountsJobsLayer,
  rateLimitLayer,
);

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
