import { destroySite } from "@repo/deploy";
import { isWorkerOf } from "@repo/domains";
import { cloudflare } from "@repo/publish-worker";
import { openRun } from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";

import { cloudHost, type Installation } from "./host.ts";

const readIds = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ id: Schema.NonEmptyString })),
);

interface Deletion {
  /** The account that asked for it, or `operator`. */
  readonly by: string;
  /** Resolves once no deployment of this project runs here any more. */
  readonly settled: () => Promise<void>;
  readonly report: (line: string) => void;
}

/**
 * Deletes a project with everything that belongs to it. The site goes first, so nobody can use a
 * half of it. Each step can be repeated, and repeating them all finishes an interrupted deletion.
 */
export async function deleteProject(
  cloud: Installation,
  project: string,
  { by, settled, report }: Deletion,
) {
  const { auth, control } = cloud;
  const host = cloudHost(cloud, project);
  const target = { accountId: auth.accountId, name: host.environment };

  report("Taking the site offline.");
  await control.closeProject(project, by);
  // A deployment can still upload something. It can also bring the site back, if it was switching to
  // its first release at that moment.
  await settled();
  await control.closeProject(project, by);

  async function detachDomains() {
    const hostnames = await host.hostnames.list();
    if (!hostnames.length) return;
    report(`Detaching ${hostnames.join(", ")}. Delete the CNAME and TXT records of each.`);
    for (const hostname of hostnames) await host.hostnames.detach(hostname);
  }

  /** Ends the workflow runs that would wake up later. The ones that have ended expire. */
  async function endRuns() {
    const storage = await host.findStorage();
    if (!storage) return;
    const query = host.query(storage.databaseId);
    const tables = await query("SELECT name FROM sqlite_schema WHERE name = 'workflow_runs'");
    if (!tables.length) return;
    for (let last = ""; ;) {
      const runs = readIds(
        await query(
          `SELECT id FROM workflow_runs WHERE environment = ? AND id > ? AND ${openRun} ORDER BY id LIMIT 100`,
          host.environment,
          last,
        ),
      ).map(({ id }) => id);
      if (!runs.length) return;
      await control.deleteRuns(project, runs);
      last = runs.at(-1) ?? "";
    }
  }

  /** An upload that timed out can finish after Alchemy has given up on it. */
  async function deleteLateWorkers(namespace: string, kind: "site" | "runtime") {
    const scripts = `/workers/dispatch/namespaces/${namespace}/scripts`;
    const found = readIds(await cloudflare(auth, `${scripts}?tags=${host.environment}:yes`));
    for (const { id } of found)
      if (isWorkerOf(project, kind, id))
        await cloudflare(auth, `${scripts}/${id}?force=true`, { method: "DELETE" });
  }

  async function first() {
    await detachDomains();
    await endRuns();
    report("Deleting the site and its data.");
  }
  if (await host.openDatabase(false))
    await destroySite(target, async () => host, { first, empty: "delete" });
  else await first();
  await deleteLateWorkers(cloud.sites, "site");
  await deleteLateWorkers(cloud.runtimes, "runtime");
  report("Deleting its builds.");
  await host.deleteSharedFiles();
  await control.finishDeletion(project);
}
