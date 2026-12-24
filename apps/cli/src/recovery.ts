import { basename, resolve } from "node:path";

import { linkProject } from "@repo/cli-session";
import { decodeBuild } from "@repo/release-format";
import { restoreSource } from "@repo/site-build";
import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { findSite, site, target } from "./target.js";

const directory = Argument.String("directory");

export const resetPassword = Command.make(
  "reset-password",
  { ...site, email: Argument.String("email") },
  ({ email, ...options }) =>
    Effect.tryPromise(async () => {
      const found = await findSite(options);
      if (found.host === "cloud")
        throw new Error(
          `On Pakshi Cloud, a Studio password opens the person's whole account. Ask the operator of ${found.origin} for a reset link.`,
        );
      const { resetStaffPassword } = await import("@repo/standalone");
      console.log(JSON.stringify(await resetStaffPassword({ ...found, email })));
    }),
).pipe(Command.withDescription("Save a private reset link for an existing Studio member"));

export const pull = Command.make(
  "pull",
  { ...site, folder: Argument.String("folder") },
  ({ folder, ...options }) =>
    Effect.tryPromise(async () => {
      const found = await findSite(options, basename(resolve(folder)));
      if (found.host === "standalone") {
        const { pull } = await import("@repo/standalone");
        console.log(JSON.stringify(await pull({ ...found, folder })));
        return;
      }
      const { origin, project, client } = found;
      const build = decodeBuild(await client.liveBuild(project));
      await restoreSource(build, folder);
      await linkProject(origin, project, folder);
      console.log(JSON.stringify({ project, buildId: build.id }));
    }),
).pipe(
  Command.withDescription(
    "Save the source of the live site in a new or empty folder. A Cloud project has the folder's name, unless you add --project",
  ),
);

export const backup = Command.make("backup", { ...target, directory }, ({ directory, ...found }) =>
  Effect.tryPromise(async () => {
    const { printReport, readStandalone } = await import("@repo/standalone");
    printReport(await readStandalone(found, { action: "backup", directory }));
  }),
).pipe(
  Command.withDescription(
    "Save application data, media and the live build in a new directory. D1 export can temporarily block queries.",
  ),
);

export const inspect = Command.make(
  "inspect",
  { ...target, reference: Argument.String("reference").pipe(Argument.optional) },
  ({ reference, ...found }) =>
    Effect.tryPromise(async () => {
      const { readStandalone } = await import("@repo/standalone");
      console.log(
        JSON.stringify(
          await readStandalone(
            found,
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
