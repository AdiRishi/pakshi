import type { Files } from "@repo/files";
import { inModule, type Database, type Events } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AccountsCalls, AccountsStaffCalls } from "../contract/index.ts";
import type { AccountDeletion } from "../hooks.ts";
import { updateAccount } from "./people/change.ts";
import { addAccount } from "./people/create.ts";
import { deleteAccount } from "./people/delete.ts";
import { listAccounts, openAccount, pageOfAccounts } from "./people/list.ts";
import {
  accountSettings,
  describeRow,
  findByEmail,
  findById,
  findSignedIn,
} from "./people/rows.ts";
import { tidy } from "./tidy.ts";

export const tidyJob = call("accounts.tidy", { input: {}, output: Schema.Void });
export const AccountsJobs = calls(tidyJob);

type Services = Database | Files | Events | AccountDeletion;

/** Refuses everything on a site without accounts, and says how to have them. */
const withAccounts =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.andThen(accountSettings, run(input));

const shown = (row: Effect.Success<ReturnType<typeof findById>>) =>
  row ? describeRow(row) : Effect.succeed(null);

export const accountsCallsLayer = AccountsCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "accounts.current": handle(withAccounts(() => Effect.flatMap(findSignedIn, shown))),
    "accounts.get": handle(
      withAccounts(({ by }) =>
        Effect.flatMap("id" in by ? findById(by.id) : findByEmail(by.email), shown),
      ),
    ),
    "accounts.page": handle(withAccounts(pageOfAccounts)),
    "accounts.add": handle(withAccounts(({ person }) => addAccount(person))),
    "accounts.update": handle(withAccounts(({ id, changes }) => updateAccount(id, changes))),
  })),
);

export const accountsStaffLayer = AccountsStaffCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "accounts.list": handle(withAccounts(listAccounts)),
    "accounts.open": handle(withAccounts(openAccount)),
    "accounts.delete": handle(withAccounts(({ id }) => deleteAccount(id))),
  })),
);

export const accountsJobsLayer = AccountsJobs.toLayer(
  Effect.map(Effect.context<Database>(), (services) => ({
    "accounts.tidy": () => tidy.pipe(Effect.orDie, Effect.provideContext(services)),
  })),
);
