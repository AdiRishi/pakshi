import { mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { newDeployerKey } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { fakeAccount, noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { expect, it, onTestFinished } from "vitest";

import { buildOf, openShop } from "../shop.ts";

async function openFolder() {
  const parent = await mkdtemp(join(tmpdir(), "pakshi-backup-"));
  onTestFinished(() => rm(parent, { recursive: true }));
  return join(parent, "shop");
}

const findDatabase = (account: ReturnType<typeof fakeAccount>, name: string) => {
  const found = account.databases.get(`${name}-runtime`);
  if (!found) throw new Error(`There is no database of ${name}.`);
  return found;
};
const databaseOf = (...of: Parameters<typeof findDatabase>) => findDatabase(...of).sql;

const handlers = {
  events: [],
  jobs: [],
  actions: [],
  reports: [],
  workflows: [{ name: "remind", input: {} }],
};

async function openBusyShop(people = 2500, build = buildOf("shop", { handlers })) {
  const shop = openShop();
  await shop.deploy(build, "new");
  const sql = databaseOf(shop.account, "shop");
  fillShop(sql, shop.account.files, people, build.definition);
  return { ...shop, sql };
}

/** What a site keeps in its bucket, without the keys of its deployers. */
const filesOf = (account: ReturnType<typeof fakeAccount>) =>
  [...account.files.keys()].filter((file) => !file.includes("/pakshi/deployers/")).toSorted();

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
  const { workflows } = await shop.backUp(folder);
  shop.account.meanwhile(null);

  const copy = readCopy(folder);
  expect(moments).toContain(contentOf(copy));

  expect(workflows).toEqual(["remind"]);
  expect(await readFile(join(folder, "files", "files%2Fa"), "utf8")).toBe("photo");
  // Nobody can sign in with it, and work that the site did itself isn't in it.
  expect(count(copy, "sessions")).toBe(0);
  expect(count(copy, "people WHERE second_step = 1")).toBe(0);
  expect(copy.prepare("SELECT id FROM work").all()).toEqual([{ id: "in a year" }]);
});

it.each([
  { damage: "truncated", change: (path: string) => writeFile(path, "p") },
  {
    damage: "replaced by one of the same length",
    change: (path: string) => writeFile(path, "other"),
  },
  { damage: "renamed", change: (path: string) => rename(path, path + "-extra") },
])("refuses to create a site when a saved photo has been $damage", async ({ change }) => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  await change(join(folder, "files", "files%2Fa"));

  const copy = openShop(fakeAccount(), "copy");
  await expect(copy.restore(folder, buildOf("copy"))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(copy.account.workers.size).toBe(0);
});

it("refuses edited records even when the backup ID still matches", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  const database = readCopy(folder);
  database.exec("DELETE FROM bookings");
  database.close();

  const copy = openShop(fakeAccount(), "copy");
  await expect(copy.restore(folder, buildOf("copy"))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(copy.account.workers.size).toBe(0);
});

it("replaces a damaged photo when resuming an incomplete backup", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  shop.account.files.delete("shop-files/files/b");
  await expect(shop.backUp(folder)).rejects.toMatchObject({ _tag: "BackupFailed" });
  await writeFile(join(folder, "files", "files%2Fa"), "wrong");
  shop.account.files.set("shop-files/files/b", Buffer.from("other"));

  await shop.backUp(folder);
  const copy = openShop(fakeAccount(), "copy");
  await copy.restore(folder, buildOf("copy"));
  expect(copy.account.files.get("copy-files/files/a")).toEqual(
    new Uint8Array(Buffer.from("photo")),
  );
});

it("keeps the last good folder after an absent night or a failed replacement", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  await expect(shop.backUp(folder, "2026-10-20")).rejects.toThrow("no complete backup");
  shop.sql.exec("INSERT INTO photos VALUES ('files/lost',5)");
  await expect(shop.backUp(folder)).rejects.toThrow("files do not match");
  const copy = openShop(shop.account, "copy");
  await copy.restore(folder, buildOf("copy"));
  expect(count(databaseOf(shop.account, "copy"), "photos")).toBe(2);
  expect(shop.account.files.get("copy-files/files/a")).toEqual(
    new Uint8Array(Buffer.from("photo")),
  );
});

it("keeps the previous backup if a deployment installs a module during the export", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  shop.account.before("/deploy/backup/files", async () => {
    shop.sql.exec("INSERT INTO pakshi_migrations VALUES ('new-module', 1, 'first')");
  });

  await expect(shop.backUp(folder)).rejects.toMatchObject({ _tag: "BackupFailed" });
  const copy = openShop(shop.account, "copy");
  await copy.restore(folder, buildOf("copy"));
  expect(await copy.page()).toMatchObject({ page: "copy" });
});

it("restores a site without reinstalling a module the owner removed", async () => {
  const shop = await openBusyShop(5);
  shop.sql.exec(`
    INSERT INTO pakshi_migrations VALUES ('acme-bookings', 1, 'first');
    CREATE TABLE acme_bookings_classes (title TEXT NOT NULL);
    INSERT INTO acme_bookings_classes VALUES ('Watercolour')`);
  const folder = await openFolder();
  await shop.backUp(folder);
  const copy = openShop(shop.account, "copy");
  await copy.restore(folder, buildOf("copy"));
  expect(await copy.page()).toMatchObject({ page: "copy" });
  const next = await copy.backUp(await openFolder());
  expect(next.migrations["acme-bookings"]).toBe(1);
});

it("refuses a restore without a module the original site still uses", async () => {
  const bookings = { id: "acme-bookings", package: "acme-bookings", options: {} };
  const shop = await openBusyShop(5, buildOf("school", { modules: { bookings } }));
  shop.sql.exec("INSERT INTO pakshi_migrations VALUES ('acme-bookings', 1, 'first')");
  const folder = await openFolder();
  await shop.backUp(folder);
  const copy = openShop(shop.account, "copy");
  await expect(copy.restore(folder, buildOf("copy"))).rejects.toThrow("acme-bookings");
});

const siteKey = "the key that only the object has";
/** As Cloudflare keeps the values of an object, and has them in its export. */
function keepSiteKey(sql: DatabaseSync) {
  sql.exec("CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID");
  sql.prepare("INSERT INTO _cf_KV VALUES ('pakshi/key', ?)").run(siteKey);
}
async function filesWithSiteKey(folder: string) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const texts = files
    .filter((one) => one.isFile())
    .map(async ({ parentPath, name }) => ({
      name,
      text: await readFile(join(parentPath, name), "latin1"),
    }));
  return (await Promise.all(texts)).flatMap(({ name, text }) =>
    text.includes(siteKey) ? [name] : [],
  );
}

it("has nothing in it of the key with which the site signs sessions", async () => {
  const shop = await openBusyShop(5);
  keepSiteKey(shop.sql);
  const folder = await openFolder();
  await shop.backUp(folder);
  expect(await filesWithSiteKey(folder)).toEqual([]);
});

it("takes nothing from a folder in which somebody has put a key for the new site", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  const { file } = await newDeployerKey(Date.UTC(2100, 0));
  await writeFile(join(folder, "files", encodeURIComponent(file)), "");
  const account = fakeAccount();
  await expect(openShop(account, "second").restore(folder, buildOf("copy"))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(account.workers.size).toBe(0);
});

it("can find words in the restored rows before anyone edits them", async () => {
  const shop = await openBusyShop(5);
  shop.sql.exec(`CREATE TABLE records_schools(id TEXT PRIMARY KEY, folded TEXT);
    CREATE VIRTUAL TABLE "pakshi_folded_records_schools#" USING fts5(
      folded, content='records_schools', tokenize='trigram case_sensitive 1');
    INSERT INTO records_schools VALUES ('one', 'ecole de musique');
    INSERT INTO "pakshi_folded_records_schools#"("pakshi_folded_records_schools#") VALUES ('rebuild')`);
  const folder = await openFolder();
  await shop.backUp(folder);
  await openShop(shop.account, "second").restore(folder, buildOf("copy"));
  const sql = databaseOf(shop.account, "second");
  expect(
    sql
      .prepare(`SELECT id FROM records_schools WHERE rowid IN
    (SELECT rowid FROM "pakshi_folded_records_schools#" WHERE folded MATCH 'musique')`)
      .all(),
  ).toEqual([{ id: "one" }]);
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

it.each([
  {
    copy: "that changed on its way",
    reason: "didn't arrive as it was sent",
    ask: (url: string) => url,
    change: (zip: Buffer) => void zip.write("99@shop.example", zip.indexOf("33@shop.example")),
  },
  {
    copy: "of another moment",
    reason: "from another moment",
    ask: (url: string) => url.replace(/bookmark=\d+/u, "bookmark=0"),
    change: () => {},
  },
])("takes no copy of the records $copy, and leaves none of it", async ({ reason, ask, change }) => {
  const account = fakeAccount();
  const onItsWay = async (...asked: Parameters<typeof fetch>) => {
    const { url, headers, method } = new Request(...asked);
    if (!url.includes("bookmark=")) return account.fetch(...asked);
    const response = await account.fetch(ask(url), { headers, method });
    if (!response.ok) return response;
    const zip = Buffer.from(await response.arrayBuffer());
    change(zip);
    return new Response(new Uint8Array(zip), response);
  };
  const shop = openShop({ ...account, fetch: onItsWay });
  const build = buildOf("shop", { handlers });
  await shop.deploy(build, "new");
  const database = findDatabase(account, "shop");
  fillShop(database.sql, account.files, 50, build.definition);
  keepSiteKey(database.sql);
  noteState(database);
  const folder = await openFolder();
  await expect(shop.backUp(folder)).rejects.toThrow(reason);
  expect(await filesWithSiteKey(folder)).toEqual([]);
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
});

it("keeps a copy private when a photo is erased during the final release check", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  const copy = openShop(fakeAccount(), "copy");
  const erased: string[] = [];
  copy.account.before("/pakshi/release", async () => {
    erased.push("files/a");
  });
  const build = buildOf("copy");
  await expect(copy.restore(folder, build, erased)).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(await copy.page()).toBeNull();
  await expect(copy.restore(folder, build, erased)).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(await copy.page()).toBeNull();

  await expect(copy.deploy(build)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(await copy.page()).toBeNull();

  const fresh = openShop(copy.account, "fresh");
  expect(await fresh.restore(folder, build, erased)).toMatchObject({ erasedFiles: ["files/a"] });
  expect(await fresh.page()).toMatchObject({ page: "copy" });
  expect(copy.account.files.has("fresh-files/files/a")).toBe(false);
  expect(copy.account.files.get("fresh-files/files/b")).toEqual(
    new Uint8Array(Buffer.from("other")),
  );
});

it.each(["set", "delete"])(
  "keeps a refused restore private across a runtime secret %s until the owner resumes it",
  async (change) => {
    const shop = await openBusyShop(5);
    const folder = await openFolder();
    await shop.backUp(folder);
    const copy = openShop(fakeAccount(), "copy");
    const key = "STRIPE_SECRET_KEY";
    if (change === "delete") await copy.setSecret(key, "old");
    const broken = buildOf("copy", { payments: { currencies: { GBP: "strype" } } });
    await expect(copy.restore(folder, broken, ["files/a"])).rejects.toThrow("strype");

    if (change === "set") await copy.setSecret(key, "new");
    else await copy.deleteSecret(key);
    expect((await copy.listSecrets()).runtime).toEqual(change === "set" ? [key] : []);
    const repaired = buildOf("copy");
    await expect(copy.deploy(repaired)).rejects.toMatchObject({ _tag: "RestoreRefused" });
    expect(await copy.page()).toBeNull();

    expect(await copy.restore(folder, repaired, ["files/a"])).toMatchObject({
      erasedFiles: ["files/a"],
    });
    expect(await copy.page()).toMatchObject({ page: "copy" });
    expect(copy.account.files.has("copy-files/files/a")).toBe(false);
    expect(copy.account.files.get("copy-files/files/b")).toEqual(
      new Uint8Array(Buffer.from("other")),
    );
  },
);

it("keeps a conflicting destination photo private and leaves it untouched", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  const copy = openShop(fakeAccount(), "copy");
  const key = "copy-files/files/a";
  copy.account.files.set(key, Buffer.from("stale"));

  await expect(copy.restore(folder, buildOf("copy"))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(await copy.page()).toBeNull();
  expect(copy.account.files.get(key)).toEqual(Buffer.from("stale"));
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
    expect(filesOf(account)).toEqual(["second-files/files/a", "second-files/files/b"]);
  }
});

const isClosed = (sql: DatabaseSync) =>
  sql.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'pakshi_rewinding'").get() !== undefined;

/** A shop that had a second release and more visitors since `at`. */
async function openRewindableShop(definition: Parameters<typeof buildOf>[1]) {
  const shop = await openBusyShop(5);
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  const before = contentOf(shop.sql);
  doBusiness(shop.sql, 1);
  shop.sql
    .prepare("INSERT INTO pakshi_releases VALUES (2, ?, 1, 1, NULL)")
    .run(JSON.stringify(buildOf("shop", { handlers, ...definition }).definition));
  return { ...shop, at, before };
}

it("goes back to earlier records, and keeps the releases that came since", async () => {
  const { rewind, at, before, sql } = await openRewindableShop({});
  await rewind(at);
  expect(contentOf(sql)).toBe(before);
  expect(sql.prepare("SELECT number FROM pakshi_releases").all()).toEqual([
    { number: 1 },
    { number: 2 },
  ]);
  expect(count(sql, "sessions")).toBe(0);
  expect(count(sql, `pakshi_restores WHERE taken_at = ${at.getTime()}`)).toBe(1);
});

it("doesn't bring back a key that was renewed since", async () => {
  const shop = await openRewindableShop({});
  const database = findDatabase(shop.account, "shop");
  const lost = database.key;
  await shop.rewind(shop.at);
  expect(database.key).toBe(lost);
  await shop.renewKey();
  await shop.rewind(shop.at);
  expect(database.key).not.toBe(lost);
});

it("refuses a time that Cloudflare has no records from", async () => {
  const { rewind, at } = await openRewindableShop({});
  await expect(rewind(new Date(at.getTime() - 60_000))).rejects.toThrow("no records from");
});

it("keeps today's Runtime in charge after a rewind to before it came", async () => {
  const shop = await openBusyShop(5);
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  await shop.deploy(buildOf("shop", { handlers }), "second");
  expect(shop.liveRuntime()).toBe(shop.runtimeVersion("second"));
  await shop.rewind(at);
  expect(shop.liveRuntime()).toBe(shop.runtimeVersion("second"));
  expect(shop.preparedBy()).toBe(shop.runtimeVersion("second"));
});

it("brings today's records back if the older ones can't fit the site", async () => {
  // The Runtime refuses this release, as it does one that a newer Pakshi can't run.
  const shop = await openRewindableShop({ payments: { currencies: { GBP: "strype" } } });
  const today = contentOf(shop.sql);
  await expect(shop.rewind(shop.at)).rejects.toThrow("strype");
  expect(contentOf(shop.sql)).toBe(today);
});

it("says how to bring today's records back if it can't do that itself", async () => {
  const shop = await openRewindableShop({ payments: { currencies: { GBP: "strype" } } });
  const { past } = findDatabase(shop.account, "shop");
  // The way back is lost, as it is when the Runtime stops answering.
  shop.account.meanwhile(() => {
    if (contentOf(shop.sql) === shop.before) past.length = 1;
  });
  await expect(shop.rewind(shop.at)).rejects.toThrow(
    /strype[\s\S]+npx pakshi rewind \S+Z --bookmark \d+/u,
  );
});

const releasesIn = (sql: DatabaseSync) =>
  sql
    .prepare("SELECT number FROM pakshi_releases")
    .all()
    .map(({ number }) => number);

it.each([false, true])("goes on with a rewind that stopped anywhere (%s)", async (applied) => {
  for (let place = 1, died = true; died; place += 1) {
    const shop = await openRewindableShop({});
    const today = contentOf(shop.sql);
    died = await shop.dieAt(place, applied, { rewindTo: shop.at });
    const isOver = contentOf(shop.sql) === shop.before && releasesIn(shop.sql).length === 2;
    const undo = await shop.rewind(shop.at);
    expect(contentOf(shop.sql), `stopped at ${place}`).toBe(shop.before);
    expect(releasesIn(shop.sql), `stopped at ${place}`).toEqual([1, 2]);
    // A second one after the end begins with the earlier records. The first has printed its way back.
    if (isOver) continue;
    const [, time = "", state = ""] = /rewind (\S+) --bookmark (\d+)/u.exec(undo) ?? [];
    await shop.rewind(new Date(time), state);
    expect(contentOf(shop.sql), `stopped at ${place}`).toBe(today);
  }
});

it("makes no backup of a site whose rewind stopped after the step back", async () => {
  const shop = await openRewindableShop({});
  shop.account.meanwhile(() => {
    if (contentOf(shop.sql) === shop.before && isClosed(shop.sql)) throw new Error("It is gone.");
  });
  await expect(shop.rewind(shop.at)).rejects.toThrow("stays closed");
  shop.account.meanwhile(null);
  await expect(shop.backUp(await openFolder())).rejects.toThrow("npx pakshi rewind");
});

it("makes a whole backup of a site whose rewind stopped before it", async () => {
  const shop = await openRewindableShop({});
  const today = contentOf(shop.sql);
  let place = 1;
  while (!isClosed(shop.sql)) await shop.dieAt((place += 1), true, { rewindTo: shop.at });
  const folder = await openFolder();
  await shop.backUp(folder);
  expect(contentOf(readCopy(folder))).toBe(today);
  const second = openShop(fakeAccount(), "second");
  await second.restore(folder, buildOf("copy"));
  expect(await second.page()).toMatchObject({ page: "copy" });
});

it("puts no site online with half of a backup", async () => {
  const folder = await openFolder();
  const shop = await openBusyShop(5);
  await shop.backUp(folder);
  const account = fakeAccount();
  const second = openShop(account, "second");
  const build = buildOf("copy");
  const isHalf = () =>
    [...account.databases.values()].some(({ sql }) =>
      sql.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'pakshi_restoring'").get(),
    );
  for (let at = 1; !isHalf(); at += 1) await second.dieAt(at, true, { restoreFrom: folder, build });
  await expect(second.deploy(build)).rejects.toThrow("restore into this site hasn't finished");
  expect(await second.page()).toBeNull();
  await second.restore(folder, build);
  expect(contentOf(databaseOf(account, "second"))).toBe(contentOf(shop.sql));
});

it("restores a chosen night from its immutable object and names files already missing", async () => {
  const shop = await openBusyShop(5);
  const root = "shop-files/pakshi/backups/2026-12-26";
  const folder = await openFolder();
  const build = buildOf("shop", { handlers });
  const schema = [
    {
      name: "pakshi_releases",
      sql: "CREATE TABLE pakshi_releases (number INTEGER PRIMARY KEY, definition TEXT, prepared_at INTEGER, live_at INTEGER, name TEXT)",
    },
    {
      name: "pakshi_restores",
      sql: "CREATE TABLE pakshi_restores (id TEXT PRIMARY KEY, taken_at INTEGER, restored_at INTEGER)",
    },
    { name: "pakshi_backups", sql: "CREATE TABLE pakshi_backups (source TEXT NOT NULL)" },
    { name: "photos", sql: "CREATE TABLE photos (key TEXT PRIMARY KEY, bytes INTEGER)" },
    {
      name: "pakshi_migrations",
      sql: "CREATE TABLE pakshi_migrations (module TEXT, number INTEGER, checksum TEXT)",
    },
  ].map((table) => ({ ...table, type: "table" }));
  const write = (key: string, value: Json) =>
    shop.account.files.set(root + key, Buffer.from(JSON.stringify(value)));
  write("/first/database.json", {
    files: [
      { key: "files/old", bytes: 4 },
      { key: "files/lost", bytes: 2 },
    ],
    missing: ["files/lost"],
    version: "nightly",
    migrations: { shop: 1, backups: 1 },
    release: 1,
    takenAt: 12345,
    schema,
    rules: {
      without: [],
      files: ["SELECT key, bytes FROM photos"],
      afterwards: [],
      withoutKey: [],
    },
    tables: [
      {
        name: "pakshi_releases",
        columns: ["number", "definition", "prepared_at", "live_at", "name"],
      },
      { name: "photos", columns: ["key", "bytes"] },
      { name: "pakshi_migrations", columns: ["module", "number", "checksum"] },
      { name: "pakshi_backups", columns: ["source"] },
    ],
  });
  write("/first/records/0", [0, [1, JSON.stringify(build.definition), 1, 1, null]]);
  write("/first/records/1", [1, ["files/old", 4]]);
  write("/first/records/2", [1, ["files/lost", 2]]);
  write("/first/records/3", [2, ["shop", 1, "shop"]]);
  write("/first/records/4", [2, ["backups", 1, "backups"]]);
  write("/first/records/5", [3, ["original"]]);
  shop.account.files.set("shop-files/files/old", Buffer.from("then"));
  await expect(shop.backUp(folder, "2026-12-26")).rejects.toThrow("no complete backup");
  write(".json", { id: "first", pages: 6 });
  expect(await shop.backUp(folder, "2026-12-26")).toMatchObject({
    files: 1,
    takenAt: 12345,
    missing: ["files/lost"],
    workflows: ["remind"],
  });
  await openShop(shop.account, "restored").restore(folder, build);
  expect(shop.account.files.get("restored-files/files/old")).toEqual(
    new Uint8Array(Buffer.from("then")),
  );
  expect(
    databaseOf(shop.account, "restored")
      .prepare("SELECT * FROM photos WHERE key='files/old'")
      .all(),
  ).toEqual([{ key: "files/old", bytes: 4 }]);
});
