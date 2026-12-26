import { restoringTable, rewindingTable } from "@repo/definition/hosting";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openDeployer } from "./deployer.ts";

type Deployer = Awaited<ReturnType<typeof openDeployer>>;

const ask = ({ post }: Deployer, ...statements: readonly string[]) =>
  post("/deploy/database", JSON.stringify({ batch: statements.map((sql) => ({ sql })) }));
it.each([
  ["a backup is half restored", restoringTable],
  ["a rewind isn't finished", rewindingTable],
])("answers only a deployer while %s", async (_, table) => {
  const deployer = await openDeployer();
  const openStudio = () => exports.default.fetch(new Request("https://runtime/studio/"));
  const whenWhole = (await openStudio()).status;

  await ask(deployer, `CREATE TABLE ${table} (id TEXT)`);
  expect((await openStudio()).status).toBe(503);
  const clock = new Request("https://runtime/clock", { method: "POST" });
  expect((await exports.default({ props: { door: "platform" } }).fetch(clock)).status).toBe(503);
  expect((await deployer.get("/deploy/backup")).status).toBe(200);

  await ask(deployer, `DROP TABLE ${table}`);
  expect((await openStudio()).status).toBe(whenWhole);
});
