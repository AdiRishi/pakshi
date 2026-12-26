import {
  commandVersion,
  commandVersionHeader,
  restoringTable,
  rewindingTable,
} from "@repo/definition/hosting";
import { closedPath } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { askAsSite, openStudio as createStudio } from "../support/studio.ts";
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
  const site = exports.default({ props: { door: "site" } });
  const call = await askAsSite("data.list", {}, null);
  expect(await call.json()).toMatchObject({ refused: { code: "closed" } });
  const page = await site.fetch(new Request(`https://site.example${closedPath}`));
  expect([page.status, await page.text()]).toEqual([
    503,
    expect.stringContaining("being restored"),
  ]);
  await expect(createStudio().call("staff.me", {})).rejects.toThrow("being restored");
  const clock = new Request("https://runtime/clock", { method: "POST" });
  expect((await exports.default({ props: { door: "platform" } }).fetch(clock)).status).toBe(503);
  expect((await deployer.get("/deploy/backup")).status).toBe(200);

  await ask(deployer, `DROP TABLE ${table}`);
  expect((await openStudio()).status).toBe(whenWhole);
});

it("asks for a newer command if this one is too old to go on", async () => {
  const { get } = await openDeployer();
  const older = { [commandVersionHeader]: String(commandVersion - 1) };
  const answer = await get("/deploy/status", older);
  expect([answer.status, await answer.json()]).toEqual([
    422,
    { refused: expect.stringContaining("Update it and run the command again") },
  ]);
});
