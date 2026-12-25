import type { Email } from "@repo/email";
import { inPlainWords } from "@repo/fields";
import type { Files } from "@repo/files";
import { call, calls } from "@repo/module/contract";
import { inModule, type Database, type Events, type Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AccountsCalls, AccountsStaffCalls } from "./contract/index.ts";
import { dropUnused } from "./fields/left-behind.ts";
import type { AccountDeletion } from "./hooks.ts";
import { changePerson, createPerson, invitePerson } from "./people/by-staff.ts";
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
export const dropUnusedJob = call("accounts.drop_unused", { input: {}, output: Schema.Void });
export const AccountsJobs = calls(tidyJob, dropUnusedJob);

type Services = Database | Files | Events | AccountDeletion | Email | Site;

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
    "accounts.add": handle(withAccounts(addAccount)),
    "accounts.update": handle(withAccounts(({ id, changes }) => updateAccount(id, changes))),
  })),
);

export const accountsStaffLayer = AccountsStaffCalls.toLayer(
  Effect.gen(function* () {
    const make = yield* inModule<Services>();
    const handle = <Input, Output>(run: Parameters<typeof make<Input, Output>>[0]) =>
      make((input: Input) =>
        withAccounts(run)(input).pipe(
          Effect.catchTag("Refusal", (refusal) => Effect.fail(inPlainWords(refusal))),
        ),
      );
    return {
      "accounts.list": handle(listAccounts),
      "accounts.open": handle(openAccount),
      "accounts.create": handle(createPerson),
      "accounts.change": handle(changePerson),
      "accounts.invite": handle(invitePerson),
      "accounts.delete": handle(({ id }) => deleteAccount(id)),
    };
  }),
);

export const accountsJobsLayer = AccountsJobs.toLayer(
  Effect.map(Effect.context<Database>(), (services) => ({
    "accounts.tidy": () => tidy.pipe(Effect.orDie, Effect.provideContext(services)),
    "accounts.drop_unused": () => dropUnused.pipe(Effect.orDie, Effect.provideContext(services)),
  })),
);
