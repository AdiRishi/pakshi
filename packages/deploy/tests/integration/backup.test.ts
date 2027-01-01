import { hash } from "node:crypto";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { newDeployerKey } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { fakeAccount, noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { expect, it } from "vitest";

import { temporaryDirectory } from "../resources.ts";
import { buildOf, openShop } from "../shop.ts";

async function openFolder() {
  const parent = await temporaryDirectory("pakshi-backup-");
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

async function openBusyShop(people = 2500, build = buildOf("shop", { handlers }), runtime = "new") {
  const shop = openShop();
  await shop.deploy(build, runtime);
  const sql = databaseOf(shop.account, "shop");
  fillShop(sql, shop.account.files, people, build.definition);
  return { ...shop, sql };
}

/** What a site keeps in its bucket, without the keys of its deployers. */
const filesOf = (account: ReturnType<typeof fakeAccount>) =>
  [...account.files.keys()].filter((file) => !file.includes("/pakshi/deployers/")).toSorted();

const readCopy = (folder: string) => new DatabaseSync(join(folder, "database.sqlite"));
async function exportedContent(shop: ReturnType<typeof openShop>) {
  const folder = await openFolder();
  await shop.backUp(folder);
  using copy = readCopy(folder);
  return contentOf(copy);
}

const count = (sql: DatabaseSync, from: string) =>
  sql.prepare(`SELECT count(*) AS n FROM ${from}`).get()?.["n"];

it("restores a single consistent snapshot while the source keeps accepting bookings", async () => {
  const shop = await openBusyShop();
  const moments = new Set<string>();
  let turn = 0;
  shop.account.meanwhile(() => {
    doBusiness(shop.sql, (turn += 1));
    moments.add(hash("sha256", contentOf(shop.sql)));
  });
  const folder = await openFolder();
  const { workflows } = await shop.backUp(folder);
  shop.account.meanwhile(null);

  const target = openShop(shop.account, "copy");
  await target.restore(folder, buildOf("copy"));
  expect(await target.page()).toMatchObject({ page: "copy", trusted: true });
  expect(moments).toContain(hash("sha256", await exportedContent(target)));
  expect(workflows).toEqual(["remind"]);
  expect(await readFile(join(folder, "files", "files%2Fa"), "utf8")).toBe("photo");
});

it("omits active sessions, second factors and finished work from the saved database", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  using copy = readCopy(folder);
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
  {
    using database = readCopy(folder);
    database.exec("DELETE FROM bookings");
  }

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

it("refuses to restore over bookings made since the backup", async () => {
  const shop = await openBusyShop(5);
  const folder = await openFolder();
  await shop.backUp(folder);
  doBusiness(shop.sql, 1);
  const today = contentOf(shop.sql);
  await expect(shop.restore(folder, buildOf("replacement"))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(await shop.page()).toMatchObject({ page: "shop" });
  expect(contentOf(shop.sql)).toBe(today);
});

it("restores records, booking rules and files into an empty site without copying secrets", async () => {
  const shop = await openBusyShop(5);
  await shop.setSecret("STRIPE_SECRET_KEY", "sk_1");
  const folder = await openFolder();
  await shop.backUp(folder);

  const second = openShop(shop.account, "second");
  expect(await second.restore(folder, buildOf("copy"))).toMatchObject({
    missingSecrets: ["STRIPE_SECRET_KEY"],
  });
  expect(await second.page()).toMatchObject({ page: "copy", trusted: true });
  expect((await second.listSecrets()).runtime).toEqual([]);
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

it.each(["before", "after"] as const)(
  "recovers a backup interrupted %s downloading a photo",
  async (when) => {
    const folder = await openFolder();
    const shop = await openBusyShop(5);
    await shop.stopAt(
      { backUpTo: folder },
      when,
      (request) => new URL(request.url).searchParams.get("key") === "files/a",
    );
    await shop.backUp(folder);
    using copy = readCopy(folder);
    expect(contentOf(copy)).toBe(contentOf(shop.sql));
    expect(await readFile(join(folder, "files", "files%2Fa"), "utf8")).toBe("photo");
    expect(await readFile(join(folder, "files", "files%2Fb"), "utf8")).toBe("other");
  },
);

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

// The seventh profile in fillShop exceeds the size of a single batch.
const largeBatch = async (request: Request) =>
  request.url.endsWith("/deploy/database") &&
  (await request.clone().text()).includes("7@shop.example");

it.each(
  (["before", "after"] as const).flatMap((when) => [
    { when, step: "a large record batch", people: 10, matches: largeBatch },
    {
      when,
      step: "a photo upload",
      people: 5,
      matches: (request: Request) =>
        request.method === "PUT" && new URL(request.url).searchParams.get("key") === "files/b",
    },
    {
      when,
      step: "release preparation",
      people: 5,
      matches: (request: Request) => request.url.endsWith("/deploy/prepare"),
    },
  ]),
)(
  "resumes a restore stopped $when $step without losing or duplicating bookings",
  async ({ when, people, matches }) => {
    const folder = await openFolder();
    const shop = await openBusyShop(people);
    await shop.backUp(folder);
    const second = openShop(fakeAccount(), "second");
    const build = buildOf("copy");
    await second.stopAt({ restoreFrom: folder, build }, when, matches);
    expect(await second.page()).toBeNull();
    await second.restore(folder, build);
    expect(await second.page()).toMatchObject({ page: "copy", trusted: true });
    expect(await exportedContent(second)).toBe(contentOf(shop.sql));
    expect(filesOf(second.account)).toEqual(["second-files/files/a", "second-files/files/b"]);
  },
);

/** A shop that had a second release and more visitors since `at`. */
async function openRewindableShop() {
  const shop = await openBusyShop(5);
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  const before = contentOf(shop.sql);
  doBusiness(shop.sql, 1);
  const winter = buildOf("winter", { handlers });
  await shop.deploy(winter, "second");
  // The provider fixture tracks live releases outside SQLite, but the export only includes SQLite.
  shop.sql
    .prepare("INSERT INTO pakshi_releases VALUES (2, ?, 1, 1, NULL)")
    .run(JSON.stringify(winter.definition));
  return { ...shop, at, before };
}

const paidThrough = Date.UTC(2100, 0, 1);
const graceEnds = Date.UTC(2100, 0, 4);

async function openPrivateShop(extra = "") {
  const shop = await openBusyShop(
    5,
    buildOf("shop", {
      collections: {
        families: { made: "records", fields: { name: { kind: "text" } } },
        courses: { made: "records", fields: { name: { kind: "text" } } },
      },
      accounts: {
        join: "anyone",
        signInWith: ["email"],
        fields: {
          family: { kind: "reference", to: "families", optional: true, visitor: "read" },
          teams: { kind: "reference", to: "families", many: true, optional: true, visitor: "read" },
        },
      },
      email: { from: "hello@shop.example" },
      payments: { currencies: { GBP: "stripe" } },
    }),
  );
  shop.sql.exec(`
    INSERT INTO pakshi_migrations VALUES ('accounts', 1, 'accounts'), ('access', 1, 'access');
    CREATE TABLE accounts (id TEXT PRIMARY KEY, blocked_at INTEGER, name TEXT, fields TEXT);
    CREATE TABLE accounts_blocked_inboxes (inbox TEXT, account_id TEXT);
    INSERT INTO accounts VALUES ('asha', NULL, NULL, '{"family:reference:families":"rao","teams:references:families":["lee","park"]}');
    INSERT INTO accounts VALUES ('ben', 1, NULL, '{}');
    INSERT INTO accounts_blocked_inboxes VALUES ('ben@shop.example', 'ben');
    CREATE TABLE access_grants (account_id TEXT, collection TEXT, entry TEXT, kind TEXT,
      source TEXT, since INTEGER, until INTEGER, closes_at INTEGER, closes_because TEXT, ended INTEGER);
    INSERT INTO access_grants VALUES ('asha', 'courses', 'pottery', 'gift', 'staff',
      1, NULL, NULL, 'expired', 0);
    INSERT INTO access_grants VALUES ('asha', 'courses', 'dance', 'subscription', 's1',
      1, ${paidThrough}, ${graceEnds}, 'not_renewed', 0);
    INSERT INTO access_grants VALUES ('asha', 'courses', 'painting', 'payment', 'p0',
      1, NULL, NULL, 'expired', 0);
    INSERT INTO access_grants VALUES ('asha', 'courses', 'print', 'gift', 'site',
      1, 2, 2, 'expired', 0);
    CREATE TABLE access_shared (through TEXT, holder TEXT, collection TEXT, entry TEXT,
      since INTEGER, until INTEGER, closes_because TEXT);
    INSERT INTO access_shared VALUES ('families', 'rao', 'courses', 'drawing', 1, NULL, 'expired'),
      ('families', 'park', 'courses', 'baking', 1, NULL, 'expired');
    ${extra}
  `);
  const at = new Date("2027-01-01T09:00Z");
  const before = contentOf(shop.sql);
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  doBusiness(shop.sql, 1);
  return { ...shop, at, before };
}

it.for([
  {
    change: "an expired gift being removed",
    sql: "DELETE FROM access_grants WHERE entry = 'print'",
  },
  {
    change: "a gift replaced by access to the whole collection",
    sql: `UPDATE access_grants SET closes_at = 2, ended = 1 WHERE entry = 'pottery';
      INSERT INTO access_grants VALUES ('asha', 'courses', 'all', 'payment', 'p1',
        2, NULL, NULL, 'expired', 0)`,
  },
  {
    change: "a block being renewed with the same inboxes",
    sql: "UPDATE accounts SET blocked_at = 3 WHERE id = 'ben'",
  },
  {
    change: "a subscription renewal",
    sql: `UPDATE access_grants SET until = ${Date.UTC(2100, 1, 1)}, closes_at = ${Date.UTC(2100, 1, 4)}
      WHERE source = 's1'`,
  },
  {
    change: "a purchase already refunded",
    sql: `INSERT INTO access_grants VALUES ('asha', 'courses', 'music', 'payment', 'p1',
      2, NULL, 3, 'refunded', 1)`,
  },
  {
    change: "a new gift",
    sql: `INSERT INTO access_grants VALUES ('asha', 'courses', 'music', 'gift', 'staff',
      2, NULL, NULL, 'expired', 0)`,
  },
  {
    change: "an account unblock",
    sql: `DELETE FROM accounts_blocked_inboxes WHERE account_id = 'ben';
      UPDATE accounts SET blocked_at = NULL WHERE id = 'ben'`,
  },
])("rewinds bookings made alongside $change", async ({ sql }) => {
  const shop = await openPrivateShop();
  shop.sql.exec(sql);
  await shop.rewind(shop.at);
  expect(contentOf(shop.sql)).toBe(shop.before);
  expect(
    shop.sql.prepare("SELECT until, closes_at FROM access_grants WHERE source = 's1'").get(),
  ).toEqual({ until: paidThrough, closes_at: graceEnds });
  expect(count(shop.sql, "access_grants WHERE entry = 'music'")).toBe(0);
  expect(count(shop.sql, "accounts WHERE id = 'ben' AND blocked_at IS NOT NULL")).toBe(1);
});

it.for([
  {
    change: "ending access after a refund",
    sql: "UPDATE access_grants SET closes_at = 2, closes_because = 'refunded', ended = 1 WHERE source = 'p0'",
    kept: "access_grants WHERE source = 'p0' AND ended = 1",
  },
  {
    change: "shortening a subscription grace period",
    sql: `UPDATE access_grants SET closes_at = ${paidThrough} WHERE source = 's1'`,
    kept: "access_grants WHERE source = 's1' AND closes_at = until",
  },
  {
    change: "blocking an additional inbox",
    sql: "INSERT INTO accounts_blocked_inboxes VALUES ('former@shop.example', 'ben')",
    kept: "accounts_blocked_inboxes WHERE inbox = 'former@shop.example'",
  },
  {
    change: "blocking an account",
    sql: `UPDATE accounts SET blocked_at = 2 WHERE id = 'asha';
      INSERT INTO accounts_blocked_inboxes VALUES ('asha@shop.example', 'asha')`,
    kept: "accounts WHERE blocked_at = 2",
  },
  {
    change: "withdrawing a shared grant",
    sql: "UPDATE access_shared SET until = 2, closes_because = 'removed' WHERE holder = 'rao'",
    kept: "access_shared WHERE closes_because = 'removed'",
  },
  {
    change: "withdrawing a gift",
    sql: "UPDATE access_grants SET closes_at = 2, closes_because = 'removed', ended = 1 WHERE entry = 'pottery'",
    kept: "access_grants WHERE ended = 1",
  },
  {
    change: "removing a family member with shared access",
    sql: `UPDATE accounts SET fields = json_remove(fields, '$."family:reference:families"') WHERE id = 'asha'`,
    kept: "accounts WHERE id = 'asha' AND fields NOT LIKE '%rao%'",
  },
  {
    change: "removing one of several teams with shared access",
    sql: `UPDATE accounts SET fields = json_remove(fields, '$."teams:references:families"[1]') WHERE id = 'asha'`,
    kept: "accounts WHERE id = 'asha' AND fields NOT LIKE '%park%'",
  },
])("keeps today's records when a rewind would undo $change", async ({ sql, kept }) => {
  const shop = await openPrivateShop();
  shop.sql.exec(sql);
  const today = contentOf(shop.sql);
  await expect(shop.rewind(shop.at)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(count(shop.sql, kept)).toBe(1);
  expect(contentOf(shop.sql)).toBe(today);
  expect(await shop.status()).toMatchObject({ unfinished: false });
});

it("keeps a withdrawal after a large class received access", async () => {
  const shop = await openPrivateShop(`
    WITH RECURSIVE class(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM class WHERE n < 1200)
      INSERT INTO accounts SELECT printf('student%04d', n), NULL, NULL, '{}' FROM class;
    INSERT INTO access_grants SELECT id, 'courses', 'music', 'gift', 'staff', 1, NULL, NULL, 'expired', 0
      FROM accounts WHERE id LIKE 'student%';`);
  shop.sql.exec(`UPDATE access_grants SET closes_at = 2, closes_because = 'removed', ended = 1
    WHERE account_id = 'student1200'`);
  await expect(shop.rewind(shop.at)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(count(shop.sql, "access_grants WHERE account_id = 'student1200' AND ended = 1")).toBe(1);
});

it("can rewind a new purchase but refuses undo that would revive its grant", async () => {
  const shop = await openPrivateShop();
  shop.sql.exec(`INSERT INTO access_grants VALUES ('asha', 'courses', 'music', 'payment', 'p1',
      2, NULL, NULL, 'expired', 0)`);
  const undo = await shop.rewind(shop.at);
  expect(count(shop.sql, "access_grants WHERE entry = 'music'")).toBe(0);
  expect(contentOf(shop.sql)).toBe(shop.before);
  await expect(followUndo(shop, undo)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(count(shop.sql, "access_grants WHERE entry = 'music'")).toBe(0);
  expect(contentOf(shop.sql)).toBe(shop.before);
  expect(await shop.status()).toMatchObject({ unfinished: false });
});

it("rewinds bookings and profile edits when private access is unchanged", async () => {
  const shop = await openPrivateShop();
  shop.sql.exec("UPDATE accounts SET name = 'Asha' WHERE id = 'asha'");
  const today = contentOf(shop.sql);
  const undo = await shop.rewind(shop.at);
  expect(contentOf(shop.sql)).toBe(shop.before);
  expect(shop.sql.prepare("SELECT name FROM accounts WHERE id = 'asha'").get()).toEqual({
    name: null,
  });
  await followUndo(shop, undo);
  expect(contentOf(shop.sql)).toBe(today);
  expect(shop.sql.prepare("SELECT name FROM accounts WHERE id = 'asha'").get()).toEqual({
    name: "Asha",
  });
});

async function openStaffShop(build = buildOf("shop")) {
  const shop = await openBusyShop(5, build, "capable");
  shop.sql.exec(`
    INSERT INTO pakshi_migrations VALUES ('staff', 1, 'staff');
    CREATE TABLE staff_setup (singleton INTEGER PRIMARY KEY, ownership INTEGER, initialized_at INTEGER);
    INSERT INTO staff_setup VALUES (1, 0, NULL);
    CREATE TABLE staff_users (id TEXT PRIMARY KEY, role TEXT);
    CREATE TABLE staff_roles (id TEXT, can TEXT);
    CREATE TABLE staff_assignments (
      staff_id TEXT REFERENCES staff_users(id) ON DELETE CASCADE, directory TEXT, target TEXT, role TEXT);
    CREATE TABLE staff_invitations (id TEXT, role TEXT);
    CREATE TABLE staff_app_required (since INTEGER);
  `);
  return shop;
}

it("keeps today's records when a rewind would reopen Studio setup", async () => {
  const shop = await openStaffShop();
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  shop.sql.exec("UPDATE staff_setup SET initialized_at = 1800000000000");
  doBusiness(shop.sql, 1);
  const today = contentOf(shop.sql);
  await expect(shop.rewind(at)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(contentOf(shop.sql)).toBe(today);
  expect(await shop.status()).toMatchObject({ unfinished: false });
});

async function openScopedShop() {
  const directory = {
    made: "records",
    label: "Offices",
    fields: { name: { kind: "text" } },
  } as const;
  const scoped = (to: string) =>
    ({
      made: "records",
      fields: { office: { kind: "reference", to } },
      staffScope: "office",
    }) as const;
  const release = (to: string) =>
    buildOf(to, {
      collections: {
        branches: directory,
        agencies: directory,
        requests: scoped(to),
        bookings: scoped("branches"),
        appointments: scoped("agencies"),
      },
    });
  const shop = await openStaffShop(release("branches"));
  shop.sql.exec(`
    INSERT INTO pakshi_migrations VALUES ('staff', 2, 'policy'), ('data', 2, 'membership');
    CREATE TABLE staff_active_scopes (collection TEXT PRIMARY KEY, key TEXT, directory TEXT);
    INSERT INTO staff_active_scopes VALUES ('requests', 'office:reference:branches', 'branches'),
      ('bookings', 'office:reference:branches', 'branches'),
      ('appointments', 'office:reference:agencies', 'agencies');
    CREATE TABLE pakshi_scope_membership (
      collection TEXT, key TEXT, revision TEXT, wanted_at INTEGER, PRIMARY KEY (collection, key));
    INSERT INTO pakshi_scope_membership SELECT collection, key, 'initial', 0 FROM staff_active_scopes;
    INSERT INTO pakshi_scope_membership VALUES ('branches', 'id', 'syd-per', 0),
      ('agencies', 'id', 'none', 0), ('requests', 'future:reference:branches', 'unrelated', 0);
    CREATE TABLE records_branches (id TEXT PRIMARY KEY, deleted_at INTEGER, held_until INTEGER);
    CREATE TABLE records_agencies (id TEXT PRIMARY KEY, deleted_at INTEGER, held_until INTEGER);
    INSERT INTO records_branches (id) VALUES ('sydney'), ('perth');
    CREATE TABLE records_requests (id TEXT PRIMARY KEY, "office:reference:branches" TEXT);
    INSERT INTO records_requests VALUES ('one', 'sydney');
    CREATE TRIGGER moved AFTER UPDATE OF "office:reference:branches" ON records_requests BEGIN
      UPDATE pakshi_scope_membership SET revision = 'moved'
        WHERE collection = 'requests' AND key = 'office:reference:branches';
    END;
    CREATE TABLE staff_scope_reviews (digest TEXT PRIMARY KEY, reviewer TEXT);
    INSERT INTO staff_scope_reviews VALUES ('earlier', 'ana');
    UPDATE staff_setup SET initialized_at = 1800000000000;
    INSERT INTO staff_users VALUES ('ana', 'owner'), ('ben', 'manager');
    INSERT INTO staff_roles VALUES ('reviewer', '["requests.read","requests.edit"]');
    INSERT INTO staff_assignments VALUES ('ana', 'branches', 'sydney', 'reviewer'),
      ('ben', 'branches', NULL, 'reviewer');
  `);
  return { ...shop, release };
}

it.for([
  { change: "revoking one target", sql: "DELETE FROM staff_assignments WHERE target = 'sydney'" },
  { change: "revoking All", sql: "DELETE FROM staff_assignments WHERE target IS NULL" },
  {
    change: "downgrading an assigned role",
    sql: `UPDATE staff_roles SET can = '["requests.read"]'`,
  },
  { change: "removing a member", sql: "DELETE FROM staff_users WHERE id = 'ben'" },
  {
    change: "moving a request between two live offices",
    sql: `UPDATE records_requests SET "office:reference:branches" = 'perth'`,
  },
  {
    change: "replacing a directory record under the same ID",
    sql: "UPDATE pakshi_scope_membership SET revision = 'recreated' WHERE collection = 'branches'",
  },
  {
    change: "losing the active restriction",
    sql: "DELETE FROM staff_active_scopes WHERE collection = 'requests'",
  },
  {
    change: "losing the source membership watch",
    sql: "DELETE FROM pakshi_scope_membership WHERE collection = 'bookings'",
  },
  { change: "changing the directory without changing grants", sql: null },
])("keeps today's records when rewinding would undo $change", async ({ sql }) => {
  const shop = await openScopedShop();
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  if (sql === null) {
    const next = shop.release("agencies");
    await shop.deploy(next, "capable upgrade");
    shop.sql
      .prepare("INSERT INTO pakshi_releases VALUES (2, ?, 1, 1, NULL)")
      .run(JSON.stringify(next.definition));
    shop.sql
      .exec(`UPDATE staff_active_scopes SET key = 'office:reference:agencies', directory = 'agencies'
      WHERE collection = 'requests';
      INSERT INTO pakshi_scope_membership VALUES ('requests', 'office:reference:agencies', 'next', 1)`);
  } else shop.sql.exec(sql);
  doBusiness(shop.sql, 1);
  const today = contentOf(shop.sql);
  await expect(shop.rewind(at)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(contentOf(shop.sql)).toBe(today);
  expect(await shop.status()).toMatchObject({ unfinished: false });
});

it("keeps the site open when both times have the same incorrect stored reference", async () => {
  const shop = await openScopedShop();
  shop.sql.exec(
    `UPDATE staff_active_scopes SET key = 'future:reference:branches' WHERE collection = 'requests'`,
  );
  const at = new Date("2027-01-01T09:00Z");
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  doBusiness(shop.sql, 1);
  const today = contentOf(shop.sql);
  await expect(shop.rewind(at)).rejects.toMatchObject({ _tag: "RestoreRefused" });
  expect(contentOf(shop.sql)).toBe(today);
  expect(await shop.status()).toMatchObject({ unfinished: false });
});

it("rewinds across unrelated membership changes without reviving a review", async () => {
  const shop = await openScopedShop();
  const at = new Date("2027-01-01T09:00Z");
  const before = contentOf(shop.sql);
  noteState(findDatabase(shop.account, "shop"), at.getTime());
  shop.sql
    .exec(`UPDATE pakshi_scope_membership SET revision = 'later' WHERE key = 'future:reference:branches';
    DELETE FROM staff_scope_reviews`);
  doBusiness(shop.sql, 1);
  await shop.rewind(at);
  expect(contentOf(shop.sql)).toBe(before);
  expect(count(shop.sql, "staff_scope_reviews")).toBe(0);
});

it("rewinds bookings and signs everyone out while keeping the current release and Runtime", async () => {
  const shop = await openRewindableShop();
  const { at, before, sql } = shop;
  const current = await shop.status();
  await shop.rewind(at);
  expect(await shop.page()).toMatchObject({ page: "winter", release: 2, trusted: true });
  expect(await shop.status()).toMatchObject({
    release: 2,
    runtime: current.runtime,
    unfinished: false,
  });
  expect(contentOf(sql)).toBe(before);
  expect(sql.prepare("SELECT number FROM pakshi_releases").all()).toEqual([
    { number: 1 },
    { number: 2 },
  ]);
  expect(count(sql, "sessions")).toBe(0);
  expect(count(sql, `pakshi_restores WHERE taken_at = ${at.getTime()}`)).toBe(1);
});

it("doesn't bring back a key that was renewed since", async () => {
  const shop = await openRewindableShop();
  const lost = await shop.signingKeyName();
  await shop.rewind(shop.at);
  expect(await shop.signingKeyName()).toBe(lost);
  await shop.renewKey();
  await shop.rewind(shop.at);
  expect(await shop.signingKeyName()).not.toBe(lost);
});

it("refuses a time that Cloudflare has no records from", async () => {
  const { rewind, at, sql } = await openRewindableShop();
  const today = contentOf(sql);
  const earlier = new Date(at.getTime() - 60_000);
  await expect(rewind(earlier)).rejects.toMatchObject({ _tag: "NoHistory", at: earlier });
  expect(contentOf(sql)).toBe(today);
});

function refusingEarlierRecords(account: ReturnType<typeof fakeAccount>, disconnected: boolean) {
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/prepare"))
        return Response.json({ refused: "Two bookings share a code." }, { status: 422 });
      if (
        disconnected &&
        request.url.endsWith("/deploy/database/go") &&
        (await request.clone().text()).includes('"wayBack":null')
      )
        return new Response("Unavailable", { status: 500 });
      return account.fetch(request);
    },
  });
}

it("brings today's records back if the older ones can't fit the site", async () => {
  const shop = await openRewindableShop();
  const today = contentOf(shop.sql);
  const owner = refusingEarlierRecords(shop.account, false);
  await expect(owner.rewind(shop.at)).rejects.toMatchObject({ _tag: "DefinitionRefused" });
  expect(await shop.page()).toMatchObject({ page: "winter", trusted: true });
  expect(contentOf(shop.sql)).toBe(today);
});

async function followUndo(shop: ReturnType<typeof openShop>, command: string) {
  const [, time, bookmark] = /npx pakshi rewind (\S+Z) --bookmark (\d+)/u.exec(command) ?? [];
  if (!time || !bookmark) throw new Error(`Missing recovery command in ${command}`);
  await shop.rewind(new Date(time), bookmark);
}

it("gives the owner a usable command if automatic recovery cannot reach the database", async () => {
  const shop = await openRewindableShop();
  const today = contentOf(shop.sql);
  const offline = refusingEarlierRecords(shop.account, true);
  let result: unknown;
  try {
    await offline.rewind(shop.at);
  } catch (error) {
    result = error;
  }
  expect(result).toMatchObject({
    _tag: "RewindStopped",
    reason: expect.stringContaining("Two bookings share a code."),
  });
  expect(contentOf(shop.sql)).toBe(shop.before);
  if (!(result instanceof Error)) throw new Error("The rewind should have stopped.");
  await followUndo(shop, result.message);
  expect(contentOf(shop.sql)).toBe(today);
  expect(await shop.page()).toMatchObject({ page: "winter" });
});

it.each(["before", "after"] as const)(
  "resumes a rewind stopped %s moving the database and can undo it",
  async (when) => {
    const shop = await openRewindableShop();
    const today = contentOf(shop.sql);
    await shop.stopAt({ rewindTo: shop.at }, when, (request) =>
      request.url.endsWith("/deploy/database/go"),
    );
    const undo = await shop.rewind(shop.at);
    expect(contentOf(shop.sql)).toBe(shop.before);
    expect(await shop.page()).toMatchObject({ page: "winter" });
    await followUndo(shop, undo);
    expect(contentOf(shop.sql)).toBe(today);
  },
);

it("refuses a backup while a rewind has moved the database but has not reopened the site", async () => {
  const shop = await openRewindableShop();
  await shop.stopAt({ rewindTo: shop.at }, "after", (request) =>
    request.url.endsWith("/deploy/database/go"),
  );
  await expect(shop.backUp(await openFolder())).rejects.toMatchObject({
    _tag: "NotWhole",
    unfinished: "rewind",
  });
});

it("can still restore a backup taken after closure but before the database moves", async () => {
  const shop = await openRewindableShop();
  const today = contentOf(shop.sql);
  await shop.stopAt({ rewindTo: shop.at }, "before", (request) =>
    request.url.endsWith("/deploy/database/go"),
  );
  const folder = await openFolder();
  await shop.backUp(folder);
  const second = openShop(fakeAccount(), "second");
  await second.restore(folder, buildOf("copy"));
  expect(await second.page()).toMatchObject({ page: "copy" });
  expect(await exportedContent(second)).toBe(today);
});

it("prevents a regular deploy from publishing a partially restored site", async () => {
  const folder = await openFolder();
  const shop = await openBusyShop(10);
  await shop.backUp(folder);
  const second = openShop(fakeAccount(), "second");
  const build = buildOf("copy");
  await second.stopAt({ restoreFrom: folder, build }, "after", largeBatch);
  await expect(second.deploy(build)).rejects.toMatchObject({ _tag: "DefinitionRefused" });
  expect(await second.page()).toBeNull();
  await second.restore(folder, build);
  expect(await exportedContent(second)).toBe(contentOf(shop.sql));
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

it("rolls back the site code without losing bookings accepted on the newer release", async () => {
  const shop = await openBusyShop(5);
  await shop.deploy(buildOf("winter", { handlers }), "second");
  doBusiness(shop.sql, 1);
  const folder = await openFolder();

  await shop.rollBack(1);
  expect(await shop.page()).toMatchObject({ page: "shop", release: 1 });
  expect(await shop.backUp(folder)).toMatchObject({ release: 1 });
  using copy = readCopy(folder);
  expect(
    copy.prepare("SELECT person, night FROM bookings WHERE night > 1 ORDER BY person").all(),
  ).toEqual([
    { person: "a1", night: 3 },
    { person: "z1", night: 2 },
  ]);
});
