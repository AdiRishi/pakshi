import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { namesFor } from "../../src/hosted-workers.ts";
import type { Request } from "../../src/infra/contract.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const fixture = new URL("../infrastructure-cloudflare.ts", import.meta.url).href;
const account = "1".repeat(32);
const host = { account, kind: "host", name: "club" } as const;

async function install(onFinish: OnFinish, request: Request, scenario: string) {
  return runInstaller(await openFolder(onFinish), request, scenario);
}

async function runInstaller(
  folder: Awaited<ReturnType<typeof openFolder>>,
  request: Request,
  scenario: string,
) {
  await promisify(execFile)(
    process.execPath,
    [
      "--import",
      fixture,
      fileURLToPath(import.meta.resolve("#infrastructure")),
      JSON.stringify(request),
    ],
    {
      cwd: folder.path,
      env: {
        CI: "true",
        HOME: folder.path,
        ALCHEMY_HOME: folder.path,
        CLOUDFLARE_ACCOUNT_ID: account,
        CLOUDFLARE_API_TOKEN: "fixture",
        PAKSHI_BASIN_SINK_TOKEN: "writer",
        PAKSHI_BASIN_READ_TOKEN: scenario === "same" ? "writer" : "reader",
        SCENARIO: scenario,
      },
    },
  );
  await expect(folder.read("unexpected")).rejects.toThrow("ENOENT");
  return JSON.parse(await folder.read("outcome.json"));
}

it.for([
  ["apply", "occupied", "occupied"],
  ["destroy", "foreign", "unsafe"],
] as const)(
  "refuses to %s an R2 bucket the installation does not own",
  async ([action, scenario, error], { onTestFinished }) => {
    expect(await install(onTestFinished, { ...host, stack: "basin", action }, scenario)).toEqual({
      error,
    });
  },
);

it("reuses the host's directory and dispatch namespaces without reconfiguring its existing builds bucket", async ({
  onTestFinished,
}) => {
  const existingStorage = { directory: "a".repeat(32) };
  expect(
    await install(
      onTestFinished,
      { ...host, stack: "storage", initialize: false, existingStorage },
      "existing",
    ),
  ).toEqual(existingStorage);
});

it.for([
  {
    action: "apply",
    scenario: "same",
    error: "credentials",
    reason: "the reader and sink share a token",
  },
  {
    action: "destroy",
    scenario: "populated",
    error: "notEmpty",
    reason: "the bucket contains history",
  },
  {
    action: "destroy",
    scenario: "reused",
    error: "unsafe",
    reason: "another Worker took the reporting name",
  },
  {
    action: "destroy",
    scenario: "connected",
    error: "failed",
    reason: "a Runtime still references the Worker",
  },
  {
    action: "prune",
    scenario: "empty",
    error: "unsafe",
    reason: "the installation owns no catalog",
  },
] as const)(
  "refuses Basin $action when $reason",
  async ({ action, scenario, error }, { onTestFinished }) => {
    expect(await install(onTestFinished, { ...host, stack: "basin", action }, scenario)).toEqual({
      error,
    });
  },
);

const apply = { ...host, stack: "basin", action: "apply" } as const;
it.for(["catalog", "sink", "stream", "pipeline"] as const)(
  "finishes the installation after losing the %s create response",
  async (kind, { onTestFinished }) => {
    const folder = await openFolder(onTestFinished);
    expect(await runInstaller(folder, apply, `interrupt-${kind}`)).toEqual({ error: "failed" });
    const interrupted = JSON.parse(await folder.read("cloud.json"));
    expect(interrupted.resources[kind].id).toBe(`${kind}-id`);
    const recover = { [kind]: `${kind}-id` };
    expect(await runInstaller(folder, { ...apply, recover }, "resume")).toMatchObject({
      [kind]: "resume",
    });
    const { resources } = JSON.parse(await folder.read("cloud.json"));
    expect(resources).toMatchObject({
      catalog: {
        id: "catalog-id",
        credential_status: "present",
        maintenance_config: {
          compaction: { state: "enabled" },
          snapshot_expiration: {
            state: "enabled",
            max_snapshot_age: "7d",
            min_snapshots_to_keep: 1,
          },
        },
      },
      stream: { id: "stream-id", http: { enabled: false } },
      sink: { id: "sink-id", config: { bucket: "pakshi-host-club-visits", table_name: "visits" } },
      pipeline: { id: "pipeline-id", status: "running" },
      worker: { id: "pakshi-host-club-reports" },
    });
  },
);

it("leaves an active catalog alone without the exact verified ID of a pending create", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished);
  await runInstaller(folder, apply, "interrupt-catalog");
  const interrupted = await folder.read("cloud.json");
  const world = JSON.parse(interrupted);
  expect(world.resources.catalog.status).toBe("active");
  expect(world.resources.catalog.credential_status).toBeUndefined();
  expect(await runInstaller(folder, apply, "resume")).toEqual({ error: "occupied" });
  expect(await runInstaller(folder, { ...apply, recover: { catalog: "other" } }, "resume")).toEqual(
    { error: "unsafe" },
  );
  expect(await runInstaller(folder, { ...apply, action: "destroy" }, "resume")).toEqual({
    error: "unsafe",
  });
  expect(JSON.parse(await folder.read("cloud.json"))).toEqual(world);
  delete world.rows.Catalog;
  await folder.write("cloud.json", JSON.stringify(world));
  expect(
    await runInstaller(folder, { ...apply, recover: { catalog: "catalog-id" } }, "resume"),
  ).toEqual({ error: "occupied" });
  expect(JSON.parse(await folder.read("cloud.json"))).toEqual(world);
});

it.for(["pipeline", "sink", "stream"] as const)(
  "refuses a mismatched %s even when the operator confirms its ID",
  async (kind, { onTestFinished }) => {
    const folder = await openFolder(onTestFinished);
    await runInstaller(folder, apply, `interrupt-${kind}`);
    const world = JSON.parse(await folder.read("cloud.json"));
    if (kind === "pipeline")
      world.resources.pipeline.sql = "INSERT INTO other SELECT * FROM elsewhere";
    if (kind === "sink") world.resources.sink.config.bucket = "other-site";
    if (kind === "stream") world.resources.stream.schema.fields[0].name = "another_key";
    await folder.write("cloud.json", JSON.stringify(world));
    const recover = { [kind]: `${kind}-id` };
    expect(await runInstaller(folder, { ...apply, recover }, "resume")).toEqual({
      error: "unsafe",
    });
    expect(JSON.parse(await folder.read("cloud.json"))).toEqual(world);
  },
);

it("binds Edge to hosted mail, workflow allowances and the selected traffic profile", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished);
  await folder.write("edge.js", 'export default { fetch() { return new Response("Ready"); } };');
  const input = {
    account,
    installation: {
      ...namesFor("club"),
      prefix: "club",
      directory: "d".repeat(32),
      sitesDomain: "club.example",
      domainsZone: null,
      traffic: "pilot",
    },
    installationSettings: {
      name: "Lake House",
      domains: ["example.org"],
      email: "pakshi@mail.club.example",
      look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
    },
    engine: "",
    edge: folder.path + "/edge.js",
    assets: "",
  } as const;
  await runInstaller(folder, { ...host, stack: "edge", updating: false, input }, "edge");
  const upload = JSON.parse(await folder.read("upload"));
  expect(upload.bindings).toEqual(
    expect.arrayContaining([
      { type: "service", name: "MAIL", service: "club-engine", entrypoint: "HostedMail" },
      {
        type: "service",
        name: "WORKFLOW_USAGE",
        service: "club-engine",
        entrypoint: "HostedWorkflows",
      },
      { type: "plain_text", name: "TRAFFIC", text: "pilot" },
      {
        type: "ratelimit",
        name: "LIVE_BURST",
        namespace_id: "930576245",
        simple: { limit: 600, period: 60 },
      },
      {
        type: "ratelimit",
        name: "PREVIEW_BURST",
        namespace_id: "930576246",
        simple: { limit: 120, period: 60 },
      },
      {
        type: "ratelimit",
        name: "BURST_REPORTS",
        namespace_id: "930576247",
        simple: { limit: 1, period: 60 },
      },
    ]),
  );
});
