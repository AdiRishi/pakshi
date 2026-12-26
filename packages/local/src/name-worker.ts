import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { namesBeside, observability, workflowClass } from "@repo/definition/hosting";

/** What `pakshi.json` says of a site in its owner's account. The command checks it. */
interface OwnSite {
  readonly account?: string;
  readonly name?: string;
  readonly address?: string;
  readonly services?: { readonly [binding: string]: string };
  readonly ownTool?: boolean;
}

async function readOwnSite(root: string): Promise<OwnSite> {
  const text = await readFile(join(root, "pakshi.json"), "utf8").catch(() => "{}");
  return JSON.parse(text);
}

/**
 * Gives the built Worker its own names, so that Cloudflare's tools can deploy it as it is: with
 * `cf deploy`, and with nothing of Pakshi's in between. Vite only knows names for this computer.
 * Only after `npx pakshi runtime`: over a site of `npx pakshi deploy`, such an upload would break it.
 */
export async function nameWorker(
  root: string,
  output: string,
  { handlers, secrets }: Pick<SiteDefinition, "handlers" | "secrets">,
) {
  const { account, name, address, services = {}, ownTool } = await readOwnSite(root);
  if (!ownTool || account === undefined || name === undefined) return;
  const names = namesBeside(name);
  const domain = address === undefined ? null : new URL(address).hostname;
  const change = async <More>(file: string, more: More) => {
    const path = join(output, file);
    const before = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, `${JSON.stringify({ ...before, ...more }, null, 2)}\n`);
  };
  await change("config.json", { settings: { accountId: account } });
  await change("workers/default/worker.config.json", {
    name,
    ...(domain !== null && !domain.endsWith(".workers.dev") && { domains: [domain] }),
    observability: {
      enabled: observability.enabled,
      redactQueryString: observability.redact_query_string,
      logs: { enabled: observability.logs.enabled, invocationLogs: false },
      traces: observability.traces,
    },
    env: {
      ASSETS: { type: "assets" },
      PAKSHI: { type: "worker", worker: names.runtime, props: { door: "site" } },
      VERSION: { type: "version-metadata" },
      ...(handlers.workflows.length && {
        WORKFLOWS: {
          type: "workflow",
          name: names.workflows,
          worker: name,
          exportName: workflowClass,
        },
      }),
      ...Object.fromEntries(
        Object.entries(services).map(([binding, worker]) => [binding, { type: "worker", worker }]),
      ),
      // Cloudflare refuses the upload while one of these has no value.
      ...Object.fromEntries(secrets.map((secret) => [secret, { type: "secret" }])),
    },
    ...(handlers.workflows.length && {
      exports: { [workflowClass]: { type: "workflow", name: names.workflows } },
    }),
  });
}
