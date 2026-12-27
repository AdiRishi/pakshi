import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { backUp, backupCalls, databaseCalls, fillSite, openBackup } from "@repo/deploy";
import { noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished } from "vitest";

import { scriptOf } from "./fake-cloud.ts";
import { openOwnSite } from "./own-site.ts";
import { buildOf, foundBy, openWalks, siteOf } from "./project.ts";
import { dieEverywhere } from "./stopping.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

async function openFolder() {
  const parent = await mkdtemp(join(tmpdir(), "pakshi-backup-"));
  onTestFinished(() => rm(parent, { recursive: true }));
  return join(parent, "copy");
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
    found(() => cloud.openDoor(project, purpose, "ann")),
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
  const hosted = databaseOf(account, scriptOf.runtime("walks"));
  expect(contentOf(hosted)).toBe(contentOf(sql));
  expect(account.files.get("try-walks-id/files/a")).toEqual(new Uint8Array(Buffer.from("photo")));

  doBusiness(hosted, 1);
  // As the Runtime does it. The fake one doesn't write into this table.
  hosted
    .prepare("INSERT OR IGNORE INTO pakshi_releases VALUES (?, ?, 0, 0, NULL)")
    .run(walks.activated() ?? 0, JSON.stringify(build.definition));
  const back = await openFolder();
  expect((await copy(walks, back)).files).toBe(2);
  const second = openOwnSite("second", shop.account);
  await second.restore(back, build);
  expect(contentOf(databaseOf(shop.account, "second-runtime"))).toBe(contentOf(hosted));
  expect(await second.page()).toMatchObject({ page: "shop", trusted: true });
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

it.each([false, true])("goes on with a restore that stopped anywhere (%s)", async (applied) => {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  const sql = databaseOf(shop.account, "shop-runtime");
  fillShop(sql, shop.account.files, 5, build.definition);
  const folder = await openFolder();
  await shop.backUp(folder);
  const times = await dieEverywhere(async (at) => {
    const walks = await openWalks();
    const online = await walks.wantBuild(buildOf("hosted"));
    const died = await walks.dieAt(at, applied, (cloud, fetch) =>
      restore(walks, folder, { cloud, fetch }),
    );
    await walks.forgetTheDead();
    walks.want(online);
    const { cloud, account } = walks;
    // The Cloud site refuses a restore into a project that is live, whose deployment then ends by itself.
    const isLive = (walks.activated() ?? null) !== null;
    expect(
      await (isLive ? walks.converge() : restore(walks, folder, { cloud, fetch: account.fetch })),
      `stopped at ${at}`,
    ).toMatchObject({ status: "done" });
    expect(contentOf(databaseOf(account, scriptOf.runtime("walks")))).toBe(contentOf(sql));
    expect(await walks.page()).toMatchObject({ page: "hosted", trusted: true });
    expect(account.files.size).toBe(2);
    return died;
  });
  expect(times).toBeGreaterThan(30);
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
  databaseOf(walks.account, scriptOf.runtime("walks")).exec("CREATE TABLE people (id TEXT)");
  const { cloud, account } = walks;
  expect(await restore(walks, folder, { cloud, fetch: account.fetch })).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("never overwrites"),
  });
  expect(await walks.page()).toMatchObject({ page: "hosted", release: 1 });
});

it("takes the records back once, also after a try that stopped anywhere", async () => {
  const definition = siteOf("shop").definition;
  const at = new Date("2026-12-25T09:00Z");
  const times = await dieEverywhere(async (request) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("hosted"));
    const { cloud, account, project } = walks;
    const [database] = account.databases.values();
    if (!database) throw new Error("The project has no database.");
    const { sql } = database;
    fillShop(sql, account.files, 5, definition);
    const before = contentOf(sql);
    noteState(database, at.getTime());
    doBusiness(sql, 1);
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
    const died = await walks.dieAt(request, true, rewind);
    await walks.forgetTheDead();
    expect(await rewind(cloud)).toEqual({ status: "done", problem: null });
    expect(contentOf(sql), `stopped at ${request}`).toBe(before);
    // As for a record of the Cloud site from before the rewind.
    doBusiness(sql, 2);
    const later = contentOf(sql);
    expect(await rewind(cloud)).toEqual({ status: "done", problem: null });
    expect(contentOf(sql)).toBe(later);
    expect(sql.prepare("SELECT number FROM pakshi_releases").all()).toHaveLength(3);
    return died;
  });
  expect(times).toBeGreaterThan(10);
});

it("goes on until today's records are back after a rewind that failed", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("hosted"));
  const { account, project } = walks;
  const sql = databaseOf(account, scriptOf.runtime("walks"));
  const [database] = account.databases.values();
  fillShop(sql, account.files, 5, siteOf("shop").definition);
  const at = new Date("2026-12-25T09:00Z");
  if (database) noteState(database, at.getTime());
  doBusiness(sql, 1);
  const today = contentOf(sql);

  let travels = 0;
  const cloud = walks.cloudWith(async (input, init) => {
    const { url } = new Request(input, init);
    if (url.endsWith("/deploy/prepare")) return new Response("It is broken.", { status: 500 });
    if (url.endsWith("/deploy/database/go") && (travels += 1) === 2)
      return new Response("It is broken.", { status: 500 });
    return account.fetch(input, init);
  });
  const { bookmark } = foundBy(await cloud.findMoment(project, at));
  const rewind = () =>
    cloud.rewind(project, {
      id: "r1",
      at,
      bookmark,
      note: async () => {},
      report: async () => {},
    });
  expect(await rewind()).toMatchObject({ status: "later" });
  expect(contentOf(sql)).not.toBe(today);
  expect(await rewind()).toMatchObject({ problem: expect.stringContaining("problem of its own") });
  expect(contentOf(sql)).toBe(today);
});
