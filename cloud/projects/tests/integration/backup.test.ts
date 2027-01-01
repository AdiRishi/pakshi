import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { backUp, backupCalls, databaseCalls, fillSite, openBackup } from "@repo/deploy";
import { noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished } from "vitest";

import { quickClock } from "../clock.ts";
import { scriptOf } from "../fake-cloud.ts";
import { openOwnSite } from "../own-site.ts";
import { buildOf, foundBy, openWalks, siteOf } from "../project.ts";
import { interruptions, stopAt } from "../stopping.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

async function openFolder() {
  const parent = await mkdtemp(join(tmpdir(), "pakshi-backup-"));
  onTestFinished(() => rm(parent, { recursive: true }));
  return join(parent, "copy");
}

function readBackup(folder: string) {
  const database = new DatabaseSync(join(folder, "database.sqlite"), { readOnly: true });
  onTestFinished(() => database.close());
  return database;
}

/** What the `pakshi` command does on the computer of whoever makes or restores a backup. */
const onComputer = <A, E>(
  work: Effect.Effect<
    A,
    E,
    Layer.Success<typeof NodeServices.layer | typeof FetchHttpClient.layer>
  >,
  fetch: typeof globalThis.fetch,
) =>
  Effect.runPromise(
    work.pipe(
      Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provideService(Clock.Clock, quickClock()),
    ),
  );

/** Asks the platform, as a call of the Cloud site does. */
const found = <Found>(work: () => Promise<Parameters<typeof foundBy<Found>>[0]>) =>
  Effect.promise(async () => foundBy(await work()));

const openRuntime = (
  { cloud, project }: Pick<Walks, "cloud" | "project">,
  purpose: "backup" | "restore",
) =>
  Effect.map(
    found(() => cloud.openDoor(project, purpose, ["ann"])),
    ({ url, headers }) => {
      const door = { who: "The Runtime", url, headers: Effect.succeed(headers) };
      return { ...backupCalls(door), ...databaseCalls(door) };
    },
  );

const copy = ({ cloud, project, account }: Walks, folder: string) =>
  onComputer(
    Effect.gen(function* () {
      const { release, secrets } = yield* found(() => cloud.planBackup(project));
      const runtime = yield* openRuntime({ cloud, project }, "backup");
      const fs = yield* FileSystem.FileSystem;
      const exportTo = (path: string, bookmark: string) =>
        Effect.promise(() => cloud.exportDatabase(project, bookmark)).pipe(
          Effect.flatMap((outcome) =>
            outcome.status === "later"
              ? Effect.succeed(false)
              : Stream.run(
                  Stream.fromReadableStream({
                    evaluate: () => foundBy(outcome).body,
                    onError: String,
                  }),
                  fs.sink(path),
                ).pipe(Effect.orDie, Effect.as(true)),
          ),
        );
      return yield* backUp(
        {
          from: { account: "Pakshi Cloud", site: project.name, release, secrets },
          runtime,
          exportTo,
        },
        folder,
      );
    }),
    account.fetch,
  );

/** Puts a backup into the project, whose build is there already, and deploys it. */
async function restore(
  { project, want, wanted, record }: Walks,
  folder: string,
  { cloud, fetch }: { readonly cloud: Walks["cloud"]; readonly fetch: typeof globalThis.fetch },
  erasedFiles: readonly string[] = [],
) {
  const online = wanted();
  if (online.state !== "online") throw new Error("There is no build to restore into.");
  const { build, runtime, visitors } = online;
  const bring = () => cloud.converge(project, record);
  const outcome = await onComputer(
    Effect.gen(function* () {
      const backup = yield* openBackup(folder);
      want({ state: "restoring", build, runtime, visitors, backup: backup.about.id });
      const ready = yield* Effect.promise(bring);
      if (ready.status !== "done") return ready;
      yield* fillSite(yield* openRuntime({ cloud, project }, "restore"), backup, {
        accounts: [],
        files: erasedFiles,
      });
      return backup.about.id;
    }),
    fetch,
  );
  if (typeof outcome !== "string") return outcome;
  want({ ...online, restoredBackup: outcome });
  return bring();
}

const databaseOf = (
  { databases }: { readonly databases: Walks["account"]["databases"] },
  name: string,
) => {
  const database = [...databases.values()].find((one) => one.name === name);
  if (!database) throw new Error(`There is no database ${name}.`);
  return database.sql;
};

it("streams a database export before Cloudflare finishes sending the ZIP", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const zip = new TransformStream<Uint8Array, Uint8Array>();
  const writer = zip.writable.getWriter();
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    return new URL(request.url).pathname.endsWith("/export")
      ? new Response(zip.readable, { headers: { "Content-Type": "application/zip" } })
      : walks.account.fetch(request);
  });
  const { body } = foundBy(await cloud.exportDatabase(walks.project, "bookmark"));
  const reader = body.getReader();
  const first = reader.read();
  await writer.write(new Uint8Array([80, 75, 3, 4]));
  expect((await first).value).toEqual(new Uint8Array([80, 75, 3, 4]));
  await writer.close();
  expect((await reader.read()).done).toBe(true);
});

it("moves a site from its owner's account to Pakshi Cloud and back", async () => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  const sql = databaseOf(shop.account, "shop-runtime");
  fillShop(sql, shop.account.files, 2500, build.definition);
  const there = await openFolder();
  await shop.backUp(there);

  const walks = await openWalks();
  await walks.wantBuild(buildOf("hosted"));
  const { cloud, account } = walks;
  expect(await restore(walks, there, { cloud, fetch: account.fetch })).toMatchObject({
    status: "done",
    state: "online",
  });
  expect(await walks.page()).toMatchObject({ page: "hosted", trusted: true });
  const firstCopy = await openFolder();
  await copy(walks, firstCopy);
  expect(contentOf(readBackup(firstCopy))).toBe(contentOf(readBackup(there)));
  const hosted = databaseOf(account, scriptOf.runtime("walks"));
  doBusiness(hosted, 1);
  const back = await openFolder();
  expect((await copy(walks, back)).files).toBe(2);
  const backup = readBackup(back);
  expect(backup.prepare("SELECT email, credit FROM people WHERE id = 'p00011'").get()).toEqual({
    email: "moved to 1",
    credit: 15.5,
  });
  expect(
    backup.prepare("SELECT person, night FROM bookings WHERE night > 1 ORDER BY night").all(),
  ).toEqual([
    { person: "z1", night: 2 },
    { person: "a1", night: 3 },
  ]);
  expect(await readFile(join(back, "files", "files%2Fa"), "utf8")).toBe("photo");
  const second = openOwnSite("second", shop.account);
  const opened = await onComputer(openBackup(back), shop.account.fetch);
  await second.restore(opened, build);
  const returned = await openFolder();
  await second.backUp(returned);
  expect(contentOf(readBackup(returned))).toBe(contentOf(backup));
  expect(await readFile(join(returned, "files", "files%2Fb"), "utf8")).toBe("other");
  expect(await second.page()).toMatchObject({ page: "shop", trusted: true });
});

it("refuses a different backup saved to the same folder after the original was opened", async () => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  const sql = databaseOf(shop.account, "shop-runtime");
  fillShop(sql, shop.account.files, 5, build.definition);
  const folder = await openFolder();
  await shop.backUp(folder);
  const original = await onComputer(openBackup(folder), shop.account.fetch);

  doBusiness(sql, 1);
  await shop.backUp(folder);
  const second = openOwnSite("second", shop.account);
  await expect(second.restore(original, build)).rejects.toThrow("The backup changed");
  expect(await second.page()).toBeNull();
});

it("keeps an uploaded photo private if it was erased before the restore resumed", async () => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  fillShop(databaseOf(shop.account, "shop-runtime"), shop.account.files, 5, build.definition);
  const folder = await openFolder();
  await shop.backUp(folder);

  const walks = await openWalks();
  const online = await walks.wantBuild(buildOf("hosted"));
  const { cloud, account } = walks;
  const loseReply: typeof fetch = async (url, init) => {
    const response = await account.fetch(url, init);
    if (
      init?.method === "PUT" &&
      new URL(url instanceof Request ? url.url : url).searchParams.get("key") === "files/a" &&
      response.ok
    )
      return new Response("Upload interrupted", { status: 500 });
    return response;
  };
  await expect(restore(walks, folder, { cloud, fetch: loseReply })).rejects.toMatchObject({
    _tag: "RuntimeFailed",
  });
  expect(account.files.get("try-walks-id/files/a")).toEqual(new Uint8Array(Buffer.from("photo")));
  walks.want(online);
  await expect(
    restore(walks, folder, { cloud, fetch: account.fetch }, ["files/a"]),
  ).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  expect(await walks.page()).toBeNull();

  const fresh = await openWalks(account, "fresh-id", "fresh");
  await fresh.wantBuild(buildOf("hosted"));
  expect(
    await restore(fresh, folder, { cloud: fresh.cloud, fetch: account.fetch }, ["files/a"]),
  ).toMatchObject({
    status: "done",
    state: "online",
  });
  expect(account.files.has("try-fresh-id/files/a")).toBe(false);
  expect(account.files.get("try-fresh-id/files/b")).toEqual(new Uint8Array(Buffer.from("other")));
});

it.each(
  interruptions([
    { method: "PUT", path: "/runtimes/scripts/try-walks--pakshi" },
    {
      method: "POST",
      path: "/deploy/database",
      action: "creating the tables",
      body: /CREATE TABLE/u,
    },
    {
      method: "POST",
      path: "/deploy/database",
      action: "copying bookings",
      body: /INSERT OR IGNORE/u,
    },
    { method: "PUT", path: "/deploy/file", key: "files/a" },
    {
      method: "POST",
      path: "/deploy/database",
      action: "finishing the import",
      body: /CREATE TRIGGER/u,
    },
    { method: "POST", path: "/deploy/prepare" },
    { method: "PUT", path: "/sites/scripts/try-walks" },
    { method: "POST", path: "/deploy/activate" },
  ]),
)("restores bookings and photos after stopping $when $action", async (write) => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  const sql = databaseOf(shop.account, "shop-runtime");
  fillShop(sql, shop.account.files, 5, build.definition);
  const folder = await openFolder();
  await shop.backUp(folder);
  const walks = await openWalks();
  const online = await walks.wantBuild(buildOf("hosted"));
  await stopAt(walks, write, (cloud, fetch) => restore(walks, folder, { cloud, fetch }));
  await walks.forgetTheDead();
  walks.want(online);
  const { cloud, account } = walks;
  // The Cloud site refuses a restore into a project that is live, whose deployment then ends by itself.
  const isLive = (walks.activated() ?? null) !== null;
  expect(
    await (isLive ? walks.converge() : restore(walks, folder, { cloud, fetch: account.fetch })),
  ).toMatchObject({ status: "done" });
  const recovered = await openFolder();
  await copy(walks, recovered);
  expect(contentOf(readBackup(recovered))).toBe(contentOf(readBackup(folder)));
  expect(await readFile(join(recovered, "files", "files%2Fa"), "utf8")).toBe("photo");
  expect(await readFile(join(recovered, "files", "files%2Fb"), "utf8")).toBe("other");
  expect(await walks.page()).toMatchObject({ page: "hosted", trusted: true });
});

it("never puts a backup into a project that has other data", async () => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  fillShop(databaseOf(shop.account, "shop-runtime"), shop.account.files, 5, build.definition);
  const folder = await openFolder();
  await shop.backUp(folder);

  const walks = await openWalks();
  await walks.deploy(buildOf("hosted"));
  const original = databaseOf(walks.account, scriptOf.runtime("walks"));
  fillShop(original, walks.account.files, 3, siteOf("hosted").definition, "try-walks-id");
  doBusiness(original, 1);
  const before = contentOf(original);
  const { cloud, account } = walks;
  expect(await restore(walks, folder, { cloud, fetch: account.fetch })).toMatchObject({
    status: "refused",
  });
  const kept = await openFolder();
  await copy(walks, kept);
  expect(contentOf(readBackup(kept))).toBe(before);
  expect(await walks.page()).toMatchObject({ page: "hosted", release: 1 });
});

it.each(
  interruptions([
    {
      method: "PUT",
      path: "/builds",
      key: "projects/walks-id/rewinds/r1.json",
      action: "saving the return bookmark",
      body: /"isOver":false/u,
    },
    { method: "POST", path: "/deploy/database/go" },
    { method: "POST", path: "/deploy/runtime" },
    { method: "POST", path: "/deploy/prepare" },
    {
      method: "POST",
      path: "/deploy/database",
      action: "restoring the releases",
      body: /DELETE FROM/u,
    },
    {
      method: "PUT",
      path: "/builds",
      key: "projects/walks-id/rewinds/r1.json",
      action: "recording completion",
      body: /"isOver":true/u,
    },
  ]),
)("preserves later bookings on replay after a rewind stopped $when $action", async (write) => {
  const definition = siteOf("shop").definition;
  const at = new Date("2026-12-25T09:00Z");
  const walks = await openWalks();
  await walks.deploy(buildOf("hosted"));
  const { cloud, account, project } = walks;
  const [database] = account.databases.values();
  if (!database) throw new Error("The project has no database.");
  const { sql } = database;
  fillShop(sql, account.files, 5, definition, "try-walks-id");
  const before = contentOf(sql);
  noteState(database, at.getTime());
  doBusiness(sql, 1);
  foundBy(await walks.deploy(buildOf("new storefront")));
  // The simulated Runtime only persists release metadata during an import.
  const release = sql.prepare("INSERT INTO pakshi_releases VALUES (?, ?, 1, ?, NULL)");
  release.run(2, JSON.stringify(definition), 1);
  // A preview that doesn't fit the earlier records.
  const payments = { currencies: { GBP: "strype" } };
  release.run(3, JSON.stringify({ ...definition, payments }), null);

  const { bookmark } = foundBy(await cloud.findMoment(project, at));
  const rewind = (on: Walks["cloud"]) =>
    on.rewind(project, {
      id: "r1",
      at,
      bookmark,
      note: async () => {},
      report: async () => {},
    });
  await stopAt(walks, write, rewind);
  await walks.forgetTheDead();
  expect(await rewind(cloud)).toEqual({ status: "done", problem: null });
  const rewound = await openFolder();
  await copy(walks, rewound);
  expect(contentOf(readBackup(rewound))).toBe(before);
  // As for a record of the Cloud site from before the rewind.
  doBusiness(sql, 2);
  const later = contentOf(sql);
  expect(await rewind(cloud)).toEqual({ status: "done", problem: null });
  const replayed = await openFolder();
  await copy(walks, replayed);
  expect(contentOf(readBackup(replayed))).toBe(later);
  expect(await walks.page()).toMatchObject({ page: "new storefront", release: 2 });
});

it("keeps a later account block and bookings when a hosted rewind is refused", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("hosted"));
  const { cloud, account, project } = walks;
  const [database] = account.databases.values();
  if (!database) throw new Error("The project has no database.");
  const { sql } = database;
  fillShop(sql, account.files, 5, siteOf("shop").definition, "try-walks-id");
  sql.exec(`INSERT INTO pakshi_migrations VALUES ('accounts', 1, 'accounts');
    CREATE TABLE accounts (id TEXT PRIMARY KEY, blocked_at INTEGER);
    CREATE TABLE accounts_blocked_inboxes (inbox TEXT, account_id TEXT);
    INSERT INTO accounts VALUES ('asha', NULL)`);
  const at = new Date("2026-12-25T09:00Z");
  noteState(database, at.getTime());
  sql.exec("UPDATE accounts SET blocked_at = 2");
  doBusiness(sql, 1);
  const today = contentOf(sql);
  const { bookmark } = foundBy(await cloud.findMoment(project, at));
  const result = await cloud.rewind(project, {
    id: "r1",
    at,
    bookmark,
    note: async () => {},
    report: async () => {},
  });
  expect(result).toMatchObject({ status: "done", problem: expect.stringMatching(/access/i) });
  expect(sql.prepare("SELECT blocked_at FROM accounts").get()).toEqual({ blocked_at: 2 });
  expect(contentOf(sql)).toBe(today);
});

it("goes on until today's records are back after a rewind that failed", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("hosted"));
  const { account, project } = walks;
  const sql = databaseOf(account, scriptOf.runtime("walks"));
  const [database] = account.databases.values();
  fillShop(sql, account.files, 5, siteOf("shop").definition, "try-walks-id");
  const at = new Date("2026-12-25T09:00Z");
  if (database) noteState(database, at.getTime());
  doBusiness(sql, 1);
  const today = contentOf(sql);

  let wayBack = "";
  let unavailable = true;
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/prepare"))
      return new Response("It is broken.", { status: 500 });
    if (unavailable && request.url.endsWith("/deploy/database/go")) {
      const target: unknown = await request.clone().json();
      if (
        typeof target === "object" &&
        target &&
        "bookmark" in target &&
        target.bookmark === wayBack
      )
        return new Response("It is broken.", { status: 500 });
    }
    return account.fetch(request);
  });
  const { bookmark } = foundBy(await cloud.findMoment(project, at));
  const rewind = () =>
    cloud.rewind(project, {
      id: "r1",
      at,
      bookmark,
      note: async (bookmark) => {
        wayBack = bookmark;
      },
      report: async () => {},
    });
  expect(await rewind()).toMatchObject({ status: "later" });
  const partial = await openFolder();
  await expect(copy(walks, partial)).rejects.toMatchObject({ _tag: "NotWhole" });
  unavailable = false;
  expect(await rewind()).toMatchObject({ status: "done", problem: expect.any(String) });
  const recovered = await openFolder();
  await copy(walks, recovered);
  expect(contentOf(readBackup(recovered))).toBe(today);
});
