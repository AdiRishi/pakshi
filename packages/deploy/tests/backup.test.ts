import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it, onTestFinished } from "vitest";

import { fakeAccount } from "./fake-account.ts";
import { contentOf, doBusiness, fillShop } from "./shop-data.ts";
import { buildOf, openShop } from "./shop.ts";

async function openFolder() {
  const parent = await mkdtemp(join(tmpdir(), "pakshi-backup-"));
  onTestFinished(() => rm(parent, { recursive: true }));
  return join(parent, "shop");
}

const databaseOf = (account: ReturnType<typeof fakeAccount>, name: string) => {
  const found = [...account.databases.values()].find(
    (database) => database.name === `${name}-data`,
  );
  if (!found) throw new Error(`There is no database of ${name}.`);
  return found.sql;
};

const handlers = {
  events: [],
  jobs: [],
  actions: [],
  reports: [],
  workflows: [{ name: "remind", input: {} }],
};

async function openBusyShop(people = 2500) {
  const shop = openShop();
  const build = buildOf("shop", { handlers });
  await shop.deploy(build, "new");
  const sql = databaseOf(shop.account, "shop");
  fillShop(sql, shop.account.files, people, build.definition);
  return { ...shop, sql };
}

const readCopy = (folder: string) => new DatabaseSync(join(folder, "database.sqlite"));
const count = (sql: DatabaseSync, from: string) =>
  sql.prepare(`SELECT count(*) AS n FROM ${from}`).get()?.["n"];

it("copies one moment of a site that people go on using", async () => {
  const shop = await openBusyShop();
  const moments: string[] = [];
  let turn = 0;
  shop.account.meanwhile(() => {
    doBusiness(shop.sql, (turn += 1));
    moments.push(contentOf(shop.sql));
  });
  const folder = await openFolder();
  const { missingFiles, workflows } = await shop.backUp(folder);
  shop.account.meanwhile(null);

  const copy = readCopy(folder);
  expect(moments).toContain(contentOf(copy));
  expect(missingFiles).toEqual(["files/lost"]);
  expect(workflows).toEqual(["remind"]);
  expect(await readFile(join(folder, "files", "files%2Fa"), "utf8")).toBe("photo");
  // Nobody can sign in with it, and work that the site did itself isn't in it.
  expect(count(copy, "sessions")).toBe(0);
  expect(count(copy, "people WHERE second_step = 1")).toBe(0);
  expect(copy.prepare("SELECT id FROM work").all()).toEqual([{ id: "in a year" }]);
  expect(count(shop.sql, "sqlite_schema WHERE name LIKE 'pakshi_backup%'")).toBe(0);
});

it("restores into another site, and only into one without data", async () => {
  const shop = await openBusyShop();
  await shop.setSecret("STRIPE_SECRET_KEY", "sk_1");
  const folder = await openFolder();
  await shop.backUp(folder);
  await expect(shop.restore(folder, buildOf("shop"))).rejects.toThrow("never overwrites");

  const second = openShop(shop.account, "second");
  expect(await second.restore(folder, buildOf("copy"))).toMatchObject({
    missingSecrets: ["STRIPE_SECRET_KEY"],
  });
  expect(await second.page()).toMatchObject({ page: "copy", trusted: true });
  const sql = databaseOf(shop.account, "second");
  expect(contentOf(sql)).toBe(contentOf(shop.sql));
  expect(shop.account.files.get("second-files/files/b")).toEqual(
    new Uint8Array(Buffer.from("other")),
  );
  expect(count(sql, "pakshi_restores WHERE restored_at > taken_at")).toBe(1);
  // The rules of the tables came along.
  sql.exec("INSERT INTO bookings (person, night) VALUES ('p00001', 9)");
  expect(count(sql, "bookings WHERE token IS NULL")).toBe(0);
});

it.each([false, true])("goes on with a backup that stopped anywhere (%s)", async (applied) => {
  const folder = await openFolder();
  const shop = await openBusyShop(5);
  let at = 1;
  while (await shop.dieAt(at, applied, { backUpTo: folder })) at += 1;
  expect(at).toBeGreaterThan(15);
  await shop.backUp(folder);
  expect(contentOf(readCopy(folder))).toBe(contentOf(shop.sql));
  expect(await readdir(join(folder, "files"))).toEqual(["files%2Fa", "files%2Fb"]);
  expect(count(shop.sql, "sqlite_schema WHERE name LIKE 'pakshi_backup%'")).toBe(0);
});

it.each([false, true])("goes on with a restore that stopped anywhere (%s)", async (applied) => {
  const folder = await openFolder();
  const shop = await openBusyShop(5);
  await shop.backUp(folder);
  const restoreFrom = { restoreFrom: folder, build: buildOf("copy") };
  for (let at = 1, died = true; died; at += 1) {
    const account = fakeAccount();
    const second = openShop(account, "second");
    died = await second.dieAt(at, applied, restoreFrom);
    await second.restore(folder, restoreFrom.build);
    expect(contentOf(databaseOf(account, "second")), `stopped at ${at}`).toBe(contentOf(shop.sql));
    expect(await second.page()).toMatchObject({ page: "copy", trusted: true });
    expect(account.files.size).toBe(2);
  }
});
