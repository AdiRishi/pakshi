import { shopCollections } from "@repo/definition";
import { copyNight, nights, erasedAccounts } from "@repo/definition/hosting";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { copyPage, discardSnapshot, startSnapshot } from "../../src/backup/snapshot.ts";
import { sendBackup } from "../../src/backup/workflow.ts";
import { rows } from "../support/database.ts";
import { advanceTo, onSite, openSite, openAsOwner, readEmails, siteOf } from "../support/studio.ts";
import { backupInfo, openDeployer } from "./deployer.ts";

const day = 86_400_000;

async function backup(date: string, id: string, afterBegin?: () => Promise<void>) {
  await copyNight(async (_, action) => {
    const result = await sendBackup(env, { day: date, id }, action);
    if (action.kind === "begin") await afterBegin?.();
    return result;
  });
  const marker = await env.FILES.get(nights + date + ".json");
  expect(await marker?.json()).toMatchObject({ id });
  return `${nights}${date}/${id}/`;
}

it("keeps the original backup requirements when a site opens and later removes a shop", async () => {
  const { supported } = await backupInfo();
  const school = siteOf({ payments: { currencies: { GBP: "stripe" } } });
  const first = await openSite(school);
  const folder = await backup("2026-12-23", "school");

  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite({ ...school, shop, collections: shopCollections(shop) });
  await openSite(school);
  const current = await backupInfo();
  expect(supported.migrations.shop).toBeGreaterThan(0);
  expect(current.migrations.shop).toBe(supported.migrations.shop);

  const { get } = await openDeployer();
  const header = await get(`/deploy/file?key=${encodeURIComponent(folder + "database.json")}`);
  const saved = await header.json<{ release: number; migrations: Record<string, number> }>();
  expect(saved.release).toBe(first);
  expect(saved.migrations.payments).toBeGreaterThan(0);
  expect(saved.migrations).not.toHaveProperty("shop");
});

function snapshotRows(tables: readonly { name: string }[], pages: readonly string[]) {
  const entries = pages.flatMap((page) =>
    page
      .split("\n")
      .filter(Boolean)
      .map((line): [number, unknown[]] => JSON.parse(line)),
  );
  return (name: string) =>
    entries.filter(([index]) => tables[index]?.name === name).map(([, row]) => row);
}

it("keeps the original email subject when staff edit it during the nightly copy", async () => {
  await openSite(siteOf({ accounts: { join: "invited", signInWith: ["email"], fields: {} } }));
  const owner = await openAsOwner();
  const id = "accounts.invited";
  const change = (from: string | null, to: string) =>
    owner.call("email.change", { id, texts: { en: { subject: { from, to } } } });
  await change(null, "Join the choir");
  const folder = await backup("2026-12-26", "choir", async () => {
    await change("Join the choir", "Join the orchestra");
  });

  const preview = await owner.call("email.preview", { id, language: "en" });
  expect(preview.subject).toBe("Join the orchestra");
  const header = await env.FILES.get(folder + "database.json");
  assert.isNotNull(header);
  const { tables } = await header.json<{ tables: { name: string }[] }>();
  const { objects } = await env.FILES.list({ prefix: folder + "records/" });
  const pages: string[] = [];
  for (const { key } of objects) {
    const page = await env.FILES.get(key);
    assert.isNotNull(page);
    pages.push(await page.text());
  }
  const values = snapshotRows(tables, pages);
  expect(values("email_texts")).toEqual([[id, "en", "subject", "Join the choir"]]);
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
    const values = snapshotRows(tables, pages);
    expect(values("aaa").map((row) => row[0])).toEqual([1, 2, 3, 4]);
    expect(values("zzz")).toEqual([["before", 1]]);
  });
});

it("keeps seven nights of snapshots and removes older incomplete copies too", async () => {
  await openSite(siteOf({}));
  await backup("2026-12-19", "expired");
  await env.FILES.put(nights + "2026-12-19/incomplete", "partial");
  const oldest = await backup("2026-12-20", "oldest");
  await backup("2026-12-26", "latest");

  expect((await env.FILES.list({ prefix: nights + "2026-12-19" })).objects).toEqual([]);
  expect(await (await env.FILES.get(nights + "2026-12-20.json"))?.json()).toMatchObject({
    id: "oldest",
  });
  expect(await env.FILES.head(oldest + "database.json")).not.toBeNull();
  expect(await env.FILES.head(oldest + "records/0")).not.toBeNull();
});

it("warns staff when backups are overdue and clears the warning after a backup", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  const warning = expect.objectContaining({
    section: "problem",
    title: "The site has had no complete backup for two days.",
  });
  const home = () => owner.call("attention.list", {});
  expect(await home()).not.toContainEqual(warning);
  await rows("INSERT INTO pakshi_backups (began,completed) VALUES (?,NULL)", Date.now() - 3 * day);
  expect(await home()).toContainEqual(warning);
  await advanceTo(Date.now() + day);
  expect((await readEmails()).some((message) => message.text.includes("no complete backup"))).toBe(
    true,
  );
  await backup("2026-12-26", "first");
  expect(await home()).not.toContainEqual(warning);
});

it("reports a missing file once, keeps backing up and clears the warning after repair", async () => {
  const pages = { made: "content", fields: { menu: { kind: "file" } } } as const;
  await openSite(siteOf({ collections: { pages } }));
  const owner = await openAsOwner();
  await rows("INSERT INTO pakshi_backups (began) VALUES (?)", Date.now());
  const menu = new File(["Lunch at noon"], "menu.txt", { type: "text/plain" });
  const { id } = await owner.upload(menu, { accepts: { image: false, types: null, maxMb: null } });
  await owner.call("content.save_draft", {
    collection: "pages",
    id: "lunch",
    language: "en",
    seo: null,
    revision: null,
    values: { menu: { $stored: { id } } },
  });
  const { get, put } = await openDeployer();
  const [file] = await (await get("/deploy/backup/files")).json<{ key: string }[]>();
  assert.isDefined(file);
  const path = "/deploy/file?key=" + encodeURIComponent(file.key);
  const saved = await (await get(path)).text();
  expect(saved).toBe("Lunch at noon");
  await env.FILES.delete(file.key);

  const incomplete = await backup("2026-12-26", "one");
  expect(await (await env.FILES.get(incomplete + "database.json"))?.json()).toMatchObject({
    missing: [file.key],
  });
  const missing = async () =>
    (await owner.call("attention.list", {})).find(
      (item) => item.title === "Some files are missing from the site.",
    );
  const first = await missing();
  assert.isDefined(first);
  await advanceTo(Date.now() + day);
  await backup("2026-12-27", "two");
  await advanceTo(Date.now() + 2 * day);
  expect(
    (await readEmails()).filter((message) => message.text.includes("Some files are missing")),
  ).toHaveLength(1);
  expect((await missing())?.at).toBe(first.at);

  const digest = "8855a76aba6d2fa7802816fa62cbc154c0f3244be438a016e313e6ccdd18fc52";
  expect((await put(path + "&sha256=" + digest, saved)).status).toBe(200);
  const folder = await backup("2026-12-28", "three");
  expect(await (await env.FILES.get(folder + "database.json"))?.json()).toMatchObject({
    files: [{ key: file.key, bytes: 13 }],
    missing: [],
  });
  expect((await env.FILES.list({ prefix: folder + "files/" })).objects).toEqual([]);
  expect(await missing()).toBeUndefined();
  const { medium } = await owner.call("media.open", { id });
  const restored = await onSite(medium.url);
  expect(new TextDecoder().decode(await restored.arrayBuffer())).toBe("Lunch at noon");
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
  expect(await owner.call("accounts.open", { id })).toMatchObject({ email: person.email });
  await rows("CREATE TABLE pakshi_restored (id TEXT)");
  await openSite(definition);
  const replacement = await owner.call("accounts.create", { person, invite: false });
  expect(replacement.id).not.toBe(id);
  await expect(owner.call("accounts.open", { id })).rejects.toMatchObject({ code: "not_found" });
  expect(await owner.call("accounts.open", { id: replacement.id })).toMatchObject({
    email: person.email,
  });
});

it("still reports erasures when only the source bucket survives", async () => {
  const deployer = await openDeployer();
  await env.FILES.put(erasedAccounts + "removed", "");
  expect(await (await deployer.get("/deploy/backup/erased")).json()).toMatchObject({
    accounts: ["removed"],
  });
});
