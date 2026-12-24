import { basename, resolve } from "node:path";

import { linkProject, saveStaffHeader } from "@repo/cli-session";
import { createBackup, printReport } from "@repo/recovery-kit";
import { decodeBuild } from "@repo/release-format";
import { restoreSource } from "@repo/site-build";
import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { printRelease, runtimeBundle, settings, siteSetup } from "./release.js";
import { findSite, site, type Site } from "./target.js";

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
      const build = decodeBuild((await client.liveBuild(project)).bytes);
      await restoreSource(build, folder);
      await linkProject(origin, project, folder);
      console.log(JSON.stringify({ project, buildId: build.id }));
    }),
).pipe(
  Command.withDescription(
    "Save the source of the live site in a new or empty folder. A Cloud project has the folder's name, unless you add --project",
  ),
);

async function backUp(found: Site, directory: string) {
  if (found.host === "standalone") {
    const { readStandalone } = await import("@repo/standalone");
    return readStandalone(found, { action: "backup", directory });
  }
  const { project, client } = found;
  const { bytes, deployment } = await client.liveBuild(project);
  const source = client.backup(project);
  return createBackup({
    directory,
    identity: { host: "managed", project, deployment },
    mode: await source.mode(),
    build: decodeBuild(bytes),
    source: {
      ...source,
      async exportDatabase(tables) {
        const saved = await source.exportDatabase(tables);
        if (saved.deployment !== deployment)
          throw new Error("A new version went online during the backup. Run the command again.");
        return saved;
      },
    },
  });
}

export const backup = Command.make("backup", { ...site, directory }, ({ directory, ...options }) =>
  Effect.tryPromise(async () => printReport(await backUp(await findSite(options), directory))),
).pipe(
  Command.withDescription(
    "Save application data, media and the live build in a new directory. D1 export can temporarily block queries.",
  ),
);

async function inspectSite(found: Site, reference: string | undefined) {
  if (found.host === "standalone") {
    const { readStandalone } = await import("@repo/standalone");
    return readStandalone(found, {
      action: "inspect",
      ...(reference !== undefined && { reference }),
    });
  }
  const { project, origin, client } = found;
  const [session, report] = await Promise.all([
    client.scopes(),
    client.inspect(project, reference),
  ]);
  const headerFile = session?.scopes.includes("staff") ? await saveStaffHeader(origin) : undefined;
  return { ...report, headerFile };
}

export const inspect = Command.make(
  "inspect",
  {
    ...site,
    reference: Argument.String("reference").pipe(
      Argument.optional,
      Argument.map(Option.getOrUndefined),
    ),
  },
  ({ reference, ...options }) =>
    Effect.tryPromise(async () =>
      console.log(JSON.stringify(await inspectSite(await findSite(options), reference))),
    ),
).pipe(
  Command.withDescription(
    "Check deployment health, a form receipt, a checkout ID or a support reference",
  ),
);

export const restore = Command.make(
  "restore",
  {
    archive: Argument.String("archive"),
    directory: directory.pipe(Argument.optional, Argument.map(Option.getOrUndefined)),
    accountId: site.accountId,
    name: site.name,
    ...siteSetup,
  },
  ({ archive, directory, accountId, name, owner, simulateEmail }) =>
    Effect.tryPromise(async () => {
      const { restoreBackup, restoreSite } = await import("@repo/standalone");
      if (directory !== undefined && accountId === undefined && name === undefined)
        return printReport(await restoreBackup({ archive, directory }));
      if (directory !== undefined || accountId === undefined || name === undefined)
        throw new Error(
          "Pass a new directory for a local copy, or --account-id and --name to put the backup online.",
        );
      const release = await restoreSite({
        archive,
        accountId,
        name,
        ...(await runtimeBundle()),
        simulated: simulateEmail,
        settings,
      });
      await printRelease(release, owner);
    }),
).pipe(
  Command.withDescription(
    "Put a backup online as a site that has no data yet, or save a local copy in a new directory",
  ),
);
