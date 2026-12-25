import { randomBytes } from "node:crypto";

import * as Schema from "effect/Schema";

import {
  account,
  ask,
  bucketKeys,
  deleteWorker,
  json,
  prefix,
  putWorker,
  token,
} from "../account.ts";
import { bundleWorker } from "../builds.ts";
import { online, type Tools, until } from "./scenario.ts";

const Instance = Schema.Struct({ status: Schema.String, output: Schema.Json });

/** The same function in a Worker, as a step of a workflow, where the Cloud site will have it. */
export async function runInAWorker(tools: Tools) {
  const { installation, masterSecret, editions, runtimes, open, say } = tools;
  const project = open("site");
  const build = await project.upload(editions.one);
  // For some minutes, Cloudflare mixes up a workflow with a deleted one of the same name.
  const name = `${prefix}-driver-${randomBytes(2).toString("hex")}`;
  const workflow = `${name}-runs`;
  await putWorker(name, await bundleWorker("run"), [
    { type: "workflow", name: "RUNS", workflow_name: workflow, class_name: "Run" },
    { type: "service", name: "EDGE", service: installation.edge },
    { type: "r2_bucket", name: "BUILDS", bucket_name: installation.builds },
    { type: "secret_text", name: "BUCKET_KEYS", text: JSON.stringify(bucketKeys) },
    { type: "secret_text", name: "TOKEN", text: token },
    { type: "secret_text", name: "MASTER_SECRET", text: masterSecret },
    { type: "plain_text", name: "ACCOUNT", text: account },
    { type: "plain_text", name: "INSTALLATION", text: JSON.stringify(installation) },
  ]);
  const runs = `/accounts/${account}/workflows/${workflow}`;
  try {
    await ask(
      Schema.Unknown,
      "PUT",
      runs,
      json(JSON.stringify({ script_name: name, class_name: "Run" })),
    );
    const params = { project: project.project, wanted: online(build, runtimes.first) };
    const { id } = await ask(
      Schema.Struct({ id: Schema.String }),
      "POST",
      `${runs}/instances`,
      json(JSON.stringify({ params })),
    );
    const ended = await until(
      // Cloudflare doesn't find a new run at once.
      () =>
        ask(Instance, "GET", `${runs}/instances/${id}`).catch(() => ({
          status: "not there yet",
          output: null,
        })),
      ({ status }) => status === "complete" || status === "errored",
    );
    say("converge as a step of a workflow", JSON.stringify(ended));
    say("The site that it deployed", (await project.open()).status);
  } finally {
    await ask(Schema.Unknown, "DELETE", runs);
    await deleteWorker(name);
  }
}
