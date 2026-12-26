import { deployerKeyEnd, newDeployerKey, restoringTable } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { openDeployer, withKey } from "./deployer.ts";

type Deployer = Awaited<ReturnType<typeof openDeployer>>;

const ask = ({ post }: Deployer, ...statements: readonly string[]) =>
  post("/deploy/database", JSON.stringify({ batch: statements.map((sql) => ({ sql })) }));
const copy = async ({ post }: Deployer) =>
  (await post("/deploy/database/copy", "")).json<{ key: string }>();

it("copies the database as it is at one moment, while others write", async () => {
  const deployer = await openDeployer();
  // More than one part of the copy lies between the first table and the last.
  await ask(
    deployer,
    "CREATE TABLE first (n INTEGER NOT NULL)",
    "INSERT INTO first VALUES (0)",
    "CREATE TABLE filling (id INTEGER PRIMARY KEY, text TEXT NOT NULL)",
    `WITH RECURSIVE numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 9000)
      INSERT INTO filling SELECT n, hex(randomblob(512)) FROM numbers`,
    "CREATE TABLE last (n INTEGER NOT NULL)",
    "INSERT INTO last VALUES (0)",
  );
  const copying = copy(deployer);
  const writing = Array.from({ length: 20 }, () =>
    ask(deployer, "UPDATE first SET n = n + 1", "UPDATE last SET n = n + 1"),
  );
  const { key } = await copying;
  await Promise.all(writing);

  const text = (await (await env.FILES.get(key))?.text()) ?? "";
  const numberIn = (table: string) =>
    new RegExp(`INSERT INTO "${table}" VALUES\\((\\d+)\\)`, "u").exec(text)?.[1];
  expect(numberIn("first")).toBeDefined();
  expect(numberIn("last")).toBe(numberIn("first"));
});

it("keeps one copy at most, and none after the key that asked for it is over", async () => {
  const deployer = await openDeployer();
  const first = await copy(deployer);
  const second = await copy(deployer);
  expect(await env.FILES.head(first.key)).toBeNull();
  expect(await env.FILES.head(second.key)).not.toBeNull();

  // A command that died before it fetched its copy, with a key that ends in two seconds.
  const valid = deployerKeyEnd((await newDeployerKey(0)).key);
  const short = await newDeployerKey(Date.now() - valid + 2000);
  await env.FILES.put(short.file, "");
  const left = await copy(withKey(short.key));
  expect(await env.FILES.head(left.key)).not.toBeNull();
  await vi.waitFor(async () => expect(await env.FILES.head(left.key)).toBeNull(), {
    timeout: 6000,
    interval: 250,
  });
});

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
