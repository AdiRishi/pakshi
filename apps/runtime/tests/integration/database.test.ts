import { restoringTable } from "@repo/definition/hosting";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openDeployer } from "./deployer.ts";

type Deployer = Awaited<ReturnType<typeof openDeployer>>;

const ask = ({ post }: Deployer, ...statements: readonly string[]) =>
  post("/deploy/database", JSON.stringify({ batch: statements.map((sql) => ({ sql })) }));
it("answers only a deployer while a backup is half restored", async () => {
  const deployer = await openDeployer();
  const openStudio = () => exports.default.fetch(new Request("https://runtime/studio/"));
  const whenWhole = (await openStudio()).status;

  await ask(deployer, `CREATE TABLE ${restoringTable} (id TEXT NOT NULL, step INTEGER NOT NULL)`);
  expect((await openStudio()).status).toBe(503);
  expect((await deployer.get("/deploy/backup")).status).toBe(200);

  await ask(deployer, `DROP TABLE ${restoringTable}`);
  expect((await openStudio()).status).toBe(whenWhole);
});
