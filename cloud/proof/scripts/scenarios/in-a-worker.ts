import { randomBytes } from "node:crypto";

import { at } from "@repo/deploy/shared";
import * as Schema from "effect/Schema";

import { account, ask, deleteWorker, prefix, putWorker, token } from "../account.ts";
import { bundleWorker } from "../builds.ts";
import { online, type Tools, until } from "./scenario.ts";

const Instance = Schema.Struct({ status: Schema.String, output: Schema.Json });

/** The same function in a Worker, as a step of a workflow, where the Cloud site will have it. */
export async function runInAWorker(tools: Tools) {
  const { installation, editions, runtimes, open, say } = tools;
  const project = open("site");
  const build = await project.upload(editions.one);
  // For some minutes, Cloudflare mixes up a workflow with a deleted one of the same name.
  const name = `${prefix}-driver-${randomBytes(2).toString("hex")}`;
  const workflow = `${name}-runs`;
  await putWorker(name, await bundleWorker("run"), [
    { type: "workflow", name: "RUNS", workflow_name: workflow, class_name: "Run" },
    { type: "service", name: "EDGE", service: installation.edge },
    { type: "r2_bucket", name: "BUILDS", bucket_name: installation.builds },
    { type: "kv_namespace", name: "DIRECTORY", namespace_id: installation.directory },
    { type: "secret_text", name: "TOKEN", text: token },
    { type: "plain_text", name: "ACCOUNT", text: account },
    { type: "plain_text", name: "INSTALLATION", text: JSON.stringify(installation) },
  ]);
  const permission = "Workers Scripts: Edit";
  const runs = at`/accounts/${account}/workflows/${workflow}`;
  try {
    await ask(Schema.Unknown, "PUT", runs, permission, {
      body: { script_name: name, class_name: "Run" },
    });
    const params = { project: { ...project.project }, wanted: online(build, runtimes.first) };
    const { id } = await ask(
      Schema.Struct({ id: Schema.String }),
      "POST",
      at`${runs}/instances`,
      permission,
      { body: { params } },
    );
    const ended = await until(
      // Cloudflare doesn't find a new run at once.
      () =>
        ask(Instance, "GET", at`${runs}/instances/${id}`, permission).catch(() => ({
          status: "not there yet",
          output: null,
        })),
      ({ status }) => status === "complete" || status === "errored",
    );
    say("converge as a step of a workflow", JSON.stringify(ended));
    say("The site that it deployed", (await project.open()).status);
  } finally {
    await ask(Schema.Unknown, "DELETE", runs, permission);
    await deleteWorker(name);
  }
}
