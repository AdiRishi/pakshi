import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { target } from "./release.js";

const directory = Argument.String("directory");

export const resetPassword = Command.make(
  "reset-password",
  { ...target, email: Argument.String("email") },
  (input) =>
    Effect.tryPromise(async () => {
      const { resetStaffPassword } = await import("@repo/standalone");
      console.log(JSON.stringify(await resetStaffPassword(input)));
    }),
).pipe(Command.withDescription("Save a private reset link for an existing Studio member"));

export const backup = Command.make("backup", { ...target, directory }, ({ directory, ...site }) =>
  Effect.tryPromise(async () => {
    const { readStandalone } = await import("@repo/standalone");
    console.log(JSON.stringify(await readStandalone(site, { action: "backup", directory })));
  }),
).pipe(
  Command.withDescription(
    "Save application data, media and the live build in a new directory. D1 export can temporarily block queries.",
  ),
);

export const inspect = Command.make(
  "inspect",
  { ...target, receipt: Argument.String("receipt").pipe(Argument.optional) },
  ({ receipt, ...site }) =>
    Effect.tryPromise(async () => {
      const { readStandalone } = await import("@repo/standalone");
      console.log(
        JSON.stringify(
          await readStandalone(
            site,
            Option.isSome(receipt)
              ? { action: "inspect", reference: receipt.value }
              : { action: "inspect" },
          ),
        ),
      );
    }),
).pipe(Command.withDescription("Read deployment health and optional form receipt status"));

export const restore = Command.make(
  "restore",
  { archive: Argument.String("archive"), directory },
  (input) =>
    Effect.tryPromise(async () => {
      const { restoreBackup } = await import("@repo/standalone");
      console.log(JSON.stringify(await restoreBackup(input)));
    }),
).pipe(
  Command.withDescription("Verify a backup and restore an isolated local copy in a new directory"),
);
