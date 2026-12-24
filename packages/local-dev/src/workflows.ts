import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { workflowBundle, type WorkflowBundle } from "@repo/release-format";
import {
  workflowBindingName,
  workflowCatalogueSchema,
  workflowCompatibilityDate,
  workflowRevisions,
} from "@repo/workflow-protocol";
import * as Record from "effect/Record";
import type { Miniflare, MiniflareWorkerConfig } from "miniflare";

const prefix = "pakshi-workflow-";

export function isWorkflowWorker(name: string) {
  return name.startsWith(prefix);
}

export function localWorkflows(
  storage: string,
  active: readonly WorkflowBundle[],
  settings: Readonly<Record<string, string>>,
) {
  const directory = join(storage, "workflows");
  const enabled = active.length > 0 || existsSync(directory);
  const available = [...active];

  function configure(worker: MiniflareWorkerConfig) {
    const workers: { config: MiniflareWorkerConfig }[] = [];
    if (!enabled) return workers;
    const env = (worker.env ??= {});
    env.WORKFLOW_ENVIRONMENT = { type: "text", value: "local" };
    env.WORKFLOW_REVISIONS = { type: "json", value: workflowRevisions(available) };
    for (const bundle of available) {
      const key = workflowBindingName(bundle);
      if (env[key]) continue;
      const { revision, bytes } = bundle;
      const name = prefix + revision.slice(0, 40);
      env[key] = { type: "workflow", worker: name, exportName: "SiteWorkflow", name };
      workers.push({
        config: {
          name,
          compatibilityDate: workflowCompatibilityDate,
          manifest: {
            mainModule: "workflow.mjs",
            modulesRoot: process.cwd(),
            modules: { "workflow.mjs": { type: "esm", contents: new TextDecoder().decode(bytes) } },
          },
          exports: { SiteWorkflow: { type: "workflow", name } },
          env: {
            RUNTIME: {
              type: "worker",
              worker: worker.name,
              exportName: "WorkflowOperations",
              props: { revision },
            },
            ...Record.map(settings, (value) => ({ type: "text", value }) as const),
          },
        },
      });
    }
    return workers;
  }

  async function select(runtime: Miniflare, authorization: string, reload: () => Promise<void>) {
    const path = "http://127.0.0.1/workflow-catalogue";
    const headers = { authorization };
    const worker = await runtime.getWorker();
    const current = await worker.fetch(path, { headers });
    if (!current.ok) throw new Error("Failed to read the local workflow catalogue.");
    const { required, deployment } = workflowCatalogueSchema.parse(await current.json());
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = (revision: string) => join(directory, revision + ".mjs");
    for (const { bytes, revision } of active) writeFileSync(file(revision), bytes, { mode: 0o600 });
    for (const pin of required) {
      if (active.some((entry) => entry.name === pin.name && entry.revision === pin.revision))
        continue;
      const bundle = workflowBundle(pin.name, readFileSync(file(pin.revision)));
      if (bundle.revision !== pin.revision || bundle.sdk !== pin.sdk)
        throw new Error(`Cannot restore workflow ${pin.name} at ${pin.revision}.`);
      available.push(bundle);
    }
    if (available.length !== active.length) await reload();
    const selected = await (
      await runtime.getWorker()
    ).fetch(path + "/activate", {
      method: "POST",
      headers,
      body: JSON.stringify({ deployment: deployment + 1, active: workflowRevisions(active) }),
    });
    if (!selected.ok || (await selected.text()) !== String(deployment + 1))
      throw new Error("Could not activate the local workflows. Keep all running revisions.");
  }

  return { enabled, configure, select };
}
