import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { target } from "./target.js";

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

export const pull = Command.make(
  "pull",
  { ...target, folder: Argument.String("folder") },
  (input) =>
    Effect.tryPromise(async () => {
      const { pull } = await import("@repo/standalone");
      console.log(JSON.stringify(await pull(input)));
    }),
).pipe(Command.withDescription("Save the source of the live site in a new or empty folder"));

export const backup = Command.make("backup", { ...target, directory }, ({ directory, ...site }) =>
  Effect.tryPromise(async () => {
    const { printReport, readStandalone } = await import("@repo/standalone");
    printReport(await readStandalone(site, { action: "backup", directory }));
  }),
).pipe(
  Command.withDescription(
    "Save application data, media and the live build in a new directory. D1 export can temporarily block queries.",
  ),
);

export const inspect = Command.make(
  "inspect",
  { ...target, reference: Argument.String("reference").pipe(Argument.optional) },
  ({ reference, ...site }) =>
    Effect.tryPromise(async () => {
      const { readStandalone } = await import("@repo/standalone");
      console.log(
        JSON.stringify(
          await readStandalone(
            site,
            Option.isSome(reference)
              ? { action: "inspect", reference: reference.value }
              : { action: "inspect" },
          ),
        ),
      );
    }),
).pipe(
  Command.withDescription(
    "Check deployment health, a form receipt, a checkout ID or a support reference",
  ),
);

export const restore = Command.make(
  "restore",
  { archive: Argument.String("archive"), directory },
  (input) =>
    Effect.tryPromise(async () => {
      const { printReport, restoreBackup } = await import("@repo/standalone");
      printReport(await restoreBackup(input));
    }),
).pipe(
  Command.withDescription("Verify a backup and restore an isolated local copy in a new directory"),
);
