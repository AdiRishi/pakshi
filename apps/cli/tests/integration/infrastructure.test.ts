import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import type { Request } from "../../src/infra/contract.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const fixture = new URL("../infrastructure-cloudflare.ts", import.meta.url).href;
const account = "1".repeat(32);
const host = { account, kind: "host", name: "club" } as const;

async function install(onFinish: OnFinish, request: Request, scenario: string) {
  const folder = await openFolder(onFinish);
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
