import { shopCollections } from "@repo/definition";
import { copyNight, nights, erasedAccounts } from "@repo/definition/hosting";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { copyPage, discardSnapshot, startSnapshot } from "../../src/backup/snapshot.ts";
import { sendBackup } from "../../src/backup/workflow.ts";
import { rows } from "../support/database.ts";
import { advanceTo, openSite, openAsOwner, readEmails, siteOf } from "../support/studio.ts";
import { backupInfo, openDeployer } from "./deployer.ts";

it("keeps the original backup requirements when a site opens and later removes a shop", async () => {
  const { supported } = await backupInfo();
  const school = siteOf({ payments: { currencies: { GBP: "stripe" } } });
  const first = await openSite(school);
  const night = { day: "2026-12-23", id: "school" };
  await copyNight((_, action) => sendBackup(env, night, action));

  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite({ ...school, shop, collections: shopCollections(shop) });
  await openSite(school);
  const current = await backupInfo();
  expect(supported.migrations.shop).toBeGreaterThan(0);
  expect(current.migrations.shop).toBe(supported.migrations.shop);

  const { get } = await openDeployer();
  const header = await get(
    `/deploy/file?key=${encodeURIComponent(nights + night.day + "/" + night.id + "/database.json")}`,
  );
  const saved = await header.json<{ release: number; migrations: Record<string, number> }>();
  expect(saved.release).toBe(first);
  expect(saved.migrations.payments).toBeGreaterThan(0);
  expect(saved.migrations).not.toHaveProperty("shop");
});

it("keeps one moment across pages while visitors add, edit and delete rows", async () => {
  const { post } = await openDeployer();
  const definition = siteOf({});
  expect((await post("/deploy/prepare", JSON.stringify(definition))).status).toBe(200);
  const { rules } = await backupInfo();
  await runInDurableObject(env.OBJECT.getByName("site"), async (_, { storage }) => {
    const { sql } = storage;
    sql.exec(
      "CREATE TABLE aaa (id INTEGER PRIMARY KEY, body TEXT); CREATE TABLE zzz (a TEXT,b INTEGER, PRIMARY KEY(a,b)) WITHOUT ROWID; INSERT INTO zzz VALUES ('before',1)",
    );
    for (let i = 1; i <= 4; i++) sql.exec("INSERT INTO aaa VALUES (?,?)", i, "x".repeat(800000));
    const { tables } = startSnapshot(storage, "first", rules.without);
    const pages: string[] = [];
    const save = async (body: string) => {
      pages.push(body);
    };
    expect(await copyPage(storage, "first", 0, save)).toBe(false);
    sql.exec(
      "DELETE FROM aaa WHERE id=4; INSERT INTO aaa VALUES(5,'new'); UPDATE zzz SET a='after'; DELETE FROM zzz",
    );
    for (let i = 1; !(await copyPage(storage, "first", i, save)); i++) {}
    discardSnapshot(storage);
    const entries = pages.flatMap((page) =>
      page
        .split("\n")
        .filter(Boolean)
        .map((line): [number, unknown[]] => JSON.parse(line)),
    );
    const values = (name: string) =>
      entries.filter(([index]) => tables[index]?.name === name).map(([, row]) => row);
    expect(values("aaa").map((row) => row[0])).toEqual([1, 2, 3, 4]);
    expect(values("zzz")).toEqual([["before", 1]]);
  });
});

it("keeps seven nights and reports a missing object once without stopping backups", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  const warning = expect.objectContaining({
    section: "problem",
    title: "The site has had no complete backup for two days.",
  });
  const home = () => owner.call("attention.list", {});
  expect(await home()).not.toContainEqual(warning);
  await rows(
    "INSERT INTO pakshi_backups (began,completed) VALUES (?,NULL)",
    Date.now() - 3 * 86400000,
  );
  expect(await home()).toContainEqual(warning);
  await advanceTo(Date.now() + 86400000);
  expect((await readEmails()).some((message) => message.text.includes("no complete backup"))).toBe(
    true,
  );
  await rows(`INSERT INTO files (id,public_id,name,type,bytes,width,height,object,added_at,uploaded_at)
    VALUES ('first','id','Photo','text/plain',5,0,0,'original',1,1)`);
  await env.FILES.put(nights + "2026-12-19/incomplete", "partial");
  await env.FILES.put(nights + "2026-12-20.json", "previous");
  const night = { day: "2026-12-26", id: "one" };
  const run = () => copyNight((_, action) => sendBackup(env, night, action));
  await run();
  expect(await env.FILES.head(nights + "2026-12-26.json")).not.toBeNull();
  expect(
    await (await env.FILES.get(nights + "2026-12-26/one/database.json"))?.json(),
  ).toMatchObject({ missing: ["files/original"] });
  expect(await home()).not.toContainEqual(warning);
  const lost = expect.objectContaining({ title: "Some files are missing from the site." });
  expect(await home()).toContainEqual(lost);
  await advanceTo(Date.now() + 2 * 86400000);
  await run();
  await advanceTo(Date.now() + 3 * 86400000);
  expect(
    (await readEmails()).filter((message) => message.text.includes("Some files are missing")),
  ).toHaveLength(1);
  expect(await env.FILES.head(nights + "2026-12-19/incomplete")).toBeNull();
  expect(await env.FILES.head(nights + "2026-12-20.json")).not.toBeNull();
  await env.FILES.put("files/original", "photo");
  await run();
  expect((await env.FILES.list({ prefix: nights + "2026-12-26/one/files/" })).objects).toEqual([]);
  expect(await home()).not.toContainEqual(lost);
});

it("keeps a person erased when their old account is restored and the address is reused", async () => {
  const definition = siteOf({ accounts: { join: "anyone", signInWith: ["email"], fields: {} } });
  await openSite(definition);
  const owner = await openAsOwner();
  const person = { email: "asha@home.example", name: "Asha" };
  const { id } = await owner.call("accounts.create", { person, invite: false });
  await rows("CREATE TABLE earlier AS SELECT * FROM accounts");
  await owner.call("accounts.delete", { id });
  const deployer = await openDeployer();
  expect(await (await deployer.get("/deploy/backup/erased")).json()).toMatchObject({
    accounts: [id],
  });
  await rows("INSERT INTO accounts SELECT * FROM earlier");
  await rows("CREATE TABLE pakshi_restored (id TEXT)");
  await openSite(definition);
  const replacement = await owner.call("accounts.create", { person, invite: false });
  expect(replacement.id).not.toBe(id);
});

it("still reports erasures when only the source bucket survives", async () => {
  const deployer = await openDeployer();
  await env.FILES.put(erasedAccounts + "removed", "");
  expect(await (await deployer.get("/deploy/backup/erased")).json()).toMatchObject({
    accounts: ["removed"],
  });
});
