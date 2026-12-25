import type { Files } from "@repo/files";
import { Call, type Database, type Events, type Refusal, type RuleBroken } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { AccountsCalls, AccountsStaffCalls } from "../contract/index.ts";
import type { AccountDeletion } from "../hooks.ts";
import { updateAccount } from "./people/change.ts";
import { addAccount } from "./people/create.ts";
import { deleteAccount } from "./people/delete.ts";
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

/**
 * A failure of the database is nothing that a caller can expect, and a broken rule that no write
 * explained is a mistake of ours. The dispatcher logs both.
 */
const inModule = Effect.map(
  Effect.context<Services>(),
  (services) =>
    <Input, Output>(
      run: (
        input: Input,
      ) => Effect.Effect<Output, Refusal | RuleBroken | SqlError, Services | Call>,
    ) =>
    (input: Input) =>
      Effect.andThen(accountSettings, run(input)).pipe(
        Effect.catchTags({ SqlError: Effect.die, RuleBroken: Effect.die }),
        Effect.provideContext(services),
      ),
);

const shown = (row: Effect.Success<ReturnType<typeof findById>>) =>
  row ? describeRow(row) : Effect.succeed(null);

export const accountsCallsLayer = AccountsCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "accounts.current": handle(() => Effect.flatMap(findSignedIn, shown)),
    "accounts.get": handle(({ by }) =>
      Effect.flatMap("id" in by ? findById(by.id) : findByEmail(by.email), shown),
    ),
    "accounts.add": handle(({ person }) => addAccount(person)),
    "accounts.update": handle(({ id, changes }) => updateAccount(id, changes)),
  })),
);

export const accountsStaffLayer = AccountsStaffCalls.toLayer(
  Effect.map(inModule, (handle) => ({ "accounts.delete": handle(({ id }) => deleteAccount(id)) })),
);

export const accountsJobsLayer = AccountsJobs.toLayer(
  Effect.map(Effect.context<Database>(), (services) => ({
    "accounts.tidy": () => tidy.pipe(Effect.orDie, Effect.provideContext(services)),
  })),
);
