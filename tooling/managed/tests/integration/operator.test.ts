import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { media, seal, vault, writeVault } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";

import { runOperator } from "../../src/index.ts";
import { installation, pakshiCloud } from "./cloud.ts";

async function operator(context: TestContext) {
  const cloud = await pakshiCloud(context, ["walks"]);
  const output: string[] = [];
  context.mock.method(console, "log", (line: string) => output.push(line));
  const original = process.env;
  context.after(() => (process.env = original));
  return {
    ...cloud,
    run: async (args: string[], env: Record<string, string> = {}) => {
      process.env = { ...original, ...env, CLOUDFLARE_API_TOKEN: "token" };
      await runOperator(args, async () => cloud.installed);
      const report: { [name: string]: string } = JSON.parse(output.at(-1) ?? "{}");
      return report;
    },
  };
}

await test("the operator publishes a build, changes a key, rolls back and gets the source", async (context) => {
  const { run, live } = await operator(context);
  writeVault();
  const files = join(homedir(), ".pakshi/operator", installation);
  mkdirSync(files, { recursive: true });
  writeFileSync(
    join(files, "modules.json"),
    JSON.stringify({ vault: join(process.cwd(), "vault.ts") }),
  );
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
  await run(["rollback", "walks", "--settings", "walks.env"]);
  const calendar = await live("walks");
  assert.deepEqual([calendar.build, calendar.key], [builds[0], "key-two"]);
  await run(["pull", "walks", builds[1] ?? "", "copy"]);
  assert.equal(readFileSync("copy/src/index.ts", "utf8"), "map");
});

await test("the operator can't create anything for a project that nobody has created", async (context) => {
  const { run, account } = await operator(context);
  writeFileSync("calendar", encodeBuild(seal("calendar", { modules: [media] })));
  const before = account.names();
  await assert.rejects(run(["publish", "wlaks", "calendar"]), /pakshi projects create/u);
  assert.deepEqual(account.names(), before);
});
