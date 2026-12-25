import { pageRoutes } from "@repo/pages";
import type { Database, Module } from "@repo/runtime";
import * as Layer from "effect/Layer";

import { AccountsCalls, AccountsStaffCalls, LimitCalls } from "../contract/index.ts";
import {
  AccountsJobs,
  accountsCallsLayer,
  accountsJobsLayer,
  accountsStaffLayer,
  tidyJob,
} from "./calls.ts";
import { directoryLayer } from "./directory.ts";
import { prepareAccounts } from "./fields/prepare.ts";
import { accountRoutes } from "./pages/account.ts";
import { codeRoutes } from "./pages/code.ts";
import { detailsRoutes } from "./pages/details.ts";
import { googleRoutes } from "./pages/google.ts";
import { linkRoutes } from "./pages/link.ts";
import type { PageServices } from "./pages/route.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { signOutRoutes } from "./pages/sign-out.ts";
import { rateLimitLayer } from "./rate-limit.ts";
import { currentAccountLayer } from "./sessions/current-account.ts";
import { googleSettings } from "./sign-in/google.ts";
import { migrations } from "./tables.ts";

export { simulatedSession } from "./sessions/sessions.ts";
export { linkForAccount } from "./sign-in/link.ts";

export const accountsModule: Module<Database> = {
  id: "accounts",
  migrations,
  backup: { without: ["accounts_sessions", "accounts_sign_ins"] },
  calls: AccountsCalls.merge(LimitCalls),
  staff: AccountsStaffCalls,
  jobs: AccountsJobs,
  prepare: prepareAccounts,
  schedules: ({ accounts }) =>
    accounts
      ? [
          {
            name: "accounts.tidy",
            job: tidyJob._tag,
            payload: {},
            cron: "41 * * * *",
            timeZone: "UTC",
          },
        ]
      : [],
  settings: ({ accounts }) => (accounts?.signInWith.includes("google") ? googleSettings : []),
};

/** `CurrentAccount` and `Accounts`, for the modules that this one needs something from as well. */
export const signedInLayer = Layer.mergeAll(currentAccountLayer, directoryLayer);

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
