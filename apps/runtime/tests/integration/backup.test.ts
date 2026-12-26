import { type SiteDefinition } from "@repo/definition";
import {
  deployerFileOf,
  type DeployerPurpose,
  newDeployerKey,
  signDeployerKey,
} from "@repo/definition/hosting";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { backupRules } from "../../src/modules.ts";
import { inDatabase, rows } from "../support/database.ts";
import { openDeployer, withKey } from "./deployer.ts";

const definition: SiteDefinition = {
  format: 4,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

it("only has rules for a backup that fit the tables of the modules", async () => {
  const { post } = await openDeployer();
  await post("/deploy/prepare", JSON.stringify(definition));
  const { without, files, afterwards, withoutKey } = backupRules;
  const statements = [
    ...without.map((table) => `DELETE FROM ${table}`),
    ...files,
    ...afterwards.map((sql) => sql.replaceAll("$moment", "0")),
    ...withoutKey,
  ];
  const run = inDatabase((sql) => statements.forEach((statement) => sql.exec(statement)));
  await expect(run).resolves.toBeUndefined();
});

it("gives and takes the files of a backup", async () => {
  const { get, post, put } = await openDeployer();
  await put("/deploy/file?key=files%2Fone", "a photo");
  expect(await (await get("/deploy/file?key=files%2Fone")).text()).toBe("a photo");
  expect((await get("/deploy/file?key=files%2Ftwo")).status).toBe(410);
  const known = await post("/deploy/files/known", JSON.stringify(["files/one", "files/two"]));
  expect(await known.json()).toEqual(["files/one"]);
});

it("prepares no release while a restore isn't finished", async () => {
  const { post } = await openDeployer();
  const prepare = () => post("/deploy/prepare", JSON.stringify(definition));
  await rows("CREATE TABLE pakshi_restoring (id TEXT, step INTEGER)");
  const refused = await prepare();
  expect(refused.status).toBe(422);
  expect(await refused.text()).toContain("npx pakshi restore");
  await rows("DROP TABLE pakshi_restoring");
  expect((await prepare()).status).toBe(200);
});

it("lets a restore go on after it stopped, and closes the database to its key once the site is live", async () => {
  const { post } = await openDeployer();
  const prepare = () => post("/deploy/prepare", JSON.stringify(definition));
  const activate = (release: number) => post("/deploy/activate", JSON.stringify({ release }));
  await prepare();
  await activate(1);
  await rows("UPDATE pakshi_releases SET live_at = 1");
  await rows("INSERT INTO pakshi_restores VALUES ('the backup', 1, 2)");
  const { key } = await newDeployerKey(Date.now());
  const forRestore = key.replace("everything", "restore");
  await env.FILES.put((await deployerFileOf(forRestore, Date.now())) ?? "", "");
  const lookAgain = async () => {
    const batch = [{ sql: "SELECT id FROM pakshi_restores" }];
    const answer = await withKey(forRestore).post("/deploy/database", JSON.stringify({ batch }));
    return answer.status;
  };
  await prepare();
  expect(await lookAgain()).toBe(200);
  await activate(2);
  expect(await lookAgain()).toBe(422);
});

it("takes only signed keys on Pakshi Cloud, each for what it is for", async () => {
  const known = await openDeployer();
  const path = "/deploy/file?key=files%2Fsecret";
  await known.put(path, "a photo");
  Object.assign(env, { CANDIDATE: { fetch: async () => new Response() } });
  // Whoever restores a project there can write a row into its database.
  expect((await known.get(path)).status).toBe(404);

  const email = JSON.stringify({ email: "me@example.com" });
  const statusesFor = async (
    purpose: DeployerPurpose,
    now = Date.now(),
    secret = env.PAKSHI_KEY,
  ) => {
    const { get, post, put } = withKey(await signDeployerKey(secret, purpose, now));
    const answers = [
      await get(path),
      await put(path, "a photo"),
      await post("/deploy/owner", email),
    ];
    return answers.map(({ status }) => status === 404);
  };
  expect(await statusesFor("import")).toEqual([true, true, true]);
  expect(await statusesFor("backup")).toEqual([false, true, true]);
  expect(await statusesFor("restore")).toEqual([true, false, true]);
  expect(await statusesFor("everything")).toEqual([false, false, false]);
  const nothing = [true, true, true];
  expect(await statusesFor("everything", Date.now() - 16 * 60_000)).toEqual(nothing);
  expect(await statusesFor("everything", Date.now(), "another secret")).toEqual(nothing);
});
