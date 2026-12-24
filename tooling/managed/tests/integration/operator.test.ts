import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { media, seal, target, vault, writeVault } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";

import { runOperator } from "../../src/index.ts";
import { credential, installation, pakshiCloud } from "./cloud.ts";

const installed = {
  "-api": [
    { name: "RELEASES", type: "r2_bucket", bucket_name: "releases" },
    { name: "DRAFT_PREVIEWS", type: "r2_bucket", bucket_name: "drafts" },
    ...["PRODUCTION", "PREVIEW"].flatMap((stage) =>
      ["SITES", "RUNTIMES"].map((kind) => ({
        name: `${stage}_${kind}`,
        type: "dispatch_namespace",
        namespace: `${stage}-${kind}`.toLowerCase(),
      })),
    ),
  ],
  "-workflows-production": [
    { name: "WORKFLOW_CODE", type: "r2_bucket", bucket_name: "workflow-code" },
  ],
  "-workflows-preview": [{ name: "WORKFLOW_CODE", type: "r2_bucket", bucket_name: "preview-code" }],
};

/** An installation that setup has already finished. */
async function operator(context: TestContext) {
  const cloud = await pakshiCloud(context, ["walks"]);
  cloud.account.interrupt((_request, path) => {
    const [, part] = path.split(installation);
    const [suffix = "", ...rest] = part?.split("/") ?? [];
    const bindings = Object.entries(installed).find(([name]) => name === suffix)?.[1];
    if (!bindings) return;
    const result = {
      tags: [installation],
      deployments: [{ id: "live", versions: [{ version_id: "v1", percentage: 100 }] }],
      ...(rest[0] === "versions" && { bindings }),
    };
    return Response.json({ success: true, errors: [], result });
  });
  mkdirSync("state/credentials", { recursive: true });
  const project = {
    project: "walks",
    owner: "club",
    environment: "production",
    mode: "production",
  };
  const grants = [
    { operator: "guide", role: "publisher" },
    { operator: "helper", role: "reader" },
  ];
  const other = { ...project, project: "rides", owner: "stranger", grants: [] };
  writeFileSync(
    "state/host.json",
    JSON.stringify({
      name: "club",
      accountId: target.accountId,
      projects: [{ ...project, grants }, other],
    }),
  );
  for (const name of [
    "installation",
    "activation",
    "operator-club",
    "operator-guide",
    "operator-helper",
    "operator-stranger",
    "runtime-walks",
    "runtime-rides",
    "access-walks",
    "access-rides",
    "record-walks",
  ])
    writeFileSync("state/credentials/" + name, credential(name));
  const output: string[] = [];
  context.mock.method(console, "log", (line: string) => output.push(line));
  const original = process.env;
  context.after(() => (process.env = original));
  return {
    ...cloud,
    run: async (args: string[], env: Record<string, string> = {}) => {
      process.env = { ...original, ...env };
      await runOperator(["state", ...args]);
      const report: { [name: string]: string } = JSON.parse(output.at(-1) ?? "{}");
      return report;
    },
  };
}

await test("the operator publishes a build, changes a key, rolls back and gets the source", async (context) => {
  const { run, live } = await operator(context);
  writeVault();
  writeFileSync("state/modules.json", JSON.stringify({ vault: "../vault.ts" }));
  const builds = ["calendar", "map"].map((page) => {
    const build = seal(page, { modules: [vault] });
    writeFileSync(page, encodeBuild(build));
    return build.id;
  });
  // The shell may hold another customer's key, so a build never gets anything from there.
  const shell = { PAKSHI_VAULT_TOKEN: "key-of-another-customer" };
  await assert.rejects(run(["publish", "walks", "calendar"], shell), /Set PAKSHI_VAULT_TOKEN/u);
  writeFileSync("walks.env", "PAKSHI_VAULT_TOKEN=key-one");
  await run(["publish", "walks", "calendar", "--settings", "walks.env"]);
  await run(["publish", "walks", "map"]);
  const map = await live("walks");
  assert.deepEqual([map.build, map.key], [builds[1], "key-one"]);
  writeFileSync("walks.env", "PAKSHI_VAULT_TOKEN=key-two");
  const { headerFile = "" } = await run(["rollback", "walks", "--settings", "walks.env"]);
  const calendar = await live("walks");
  assert.deepEqual([calendar.build, calendar.key], [builds[0], "key-two"]);
  assert.equal(
    readFileSync(headerFile, "utf8"),
    "Authorization: Bearer " + credential("operator-club"),
  );
  await run(["pull", "walks", builds[1] ?? "", "copy"]);
  assert.equal(readFileSync("copy/src/index.ts", "utf8"), "map");
  await assert.rejects(
    run(["inspect", "walks"], { PAKSHI_OPERATOR: "guide" }),
    /Only the project owner/u,
  );
});

await test("nothing is read or created for someone without a part in the project's releases", async (context) => {
  const { run, account } = await operator(context);
  writeFileSync("calendar", encodeBuild(seal("calendar", { modules: [media] })));
  const before = account.names();
  const env = { PAKSHI_OPERATOR: "helper" };
  await assert.rejects(run(["publish", "walks", "calendar"], env), /helper may not publish walks/u);
  assert.deepEqual(account.names(), before);
  await assert.rejects(
    run(["pull", "walks", "a".repeat(64), "copy"], { PAKSHI_OPERATOR: "stranger" }),
    /Forbidden/u,
  );
});
