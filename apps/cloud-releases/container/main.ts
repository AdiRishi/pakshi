import { readFileSync } from "node:fs";
import { env } from "node:process";

import { createControl } from "@repo/cloud-client";
import { cloudHost, deleteProject, projectOperations } from "@repo/cloud-host";
import { deployRelease } from "@repo/deploy";
import { siteId } from "@repo/domains";
import * as Redacted from "effect/Redacted";
import { z } from "zod";

import { releaseServer } from "./service.ts";

/** What the Worker starts the container with. */
const environment = z.object({
  PROJECT: z.string(),
  CONTROL_URL: z.url(),
  CLOUDFLARE_API_TOKEN: z.string(),
  OPERATOR_TOKEN: z.string(),
  PROJECT_KEY: z.string(),
  INSTALLATION: z.string().transform((text) =>
    z
      .object({
        accountId: z.string(),
        name: z.string(),
        address: z.string(),
        releases: z.string(),
        workflowCode: z.string(),
        sites: z.string(),
        runtimes: z.string(),
        gateway: z.string(),
        workflowHost: z.string(),
        background: z.object({ worker: z.string(), url: z.url() }),
      })
      .parse(JSON.parse(text)),
  ),
});

/** The service for one project of the installation that these variables describe. */
export function projectService(variables: NodeJS.ProcessEnv, runtimeSource: string) {
  const { PROJECT: project, CONTROL_URL: url, ...rest } = environment.parse(variables);
  const { accountId, ...installation } = rest.INSTALLATION;
  const auth = { accountId, token: rest.CLOUDFLARE_API_TOKEN };
  const cloud = {
    ...installation,
    url,
    auth,
    control: createControl(url, rest.OPERATOR_TOKEN),
    projectKey: Redacted.make(rest.PROJECT_KEY),
  };
  const name = siteId(installation.name, project);
  return releaseServer({
    project,
    internalName: name,
    operations: projectOperations(cloud, project),
    destroy: (deletion) => deleteProject(cloud, project, deletion),
    async release(change, report) {
      const host = cloudHost(cloud, project);
      const { buildId, deployment, site, staff, main, otherAddresses } = await deployRelease(
        { accountId, name, runtimeSource, report },
        change,
        async () => host,
      );
      return {
        project,
        buildId,
        deployment,
        site,
        staff,
        studio: staff + "studio/",
        webhooks: host.publicUrl + "webhooks/",
        main,
        otherAddresses,
      };
    },
  });
}

if (import.meta.main) {
  const runtimeSource = readFileSync(new URL("runtime.mjs", import.meta.url), "utf8");
  const service = projectService(env, runtimeSource);
  service.server.listen(8080);
  process.once("SIGTERM", () => {
    service.close().then(() => process.exit(), console.error);
  });
}
