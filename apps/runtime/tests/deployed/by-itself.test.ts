import { whichReleasePath } from "@repo/definition/hosting";
import { payloadVersion, runHandler } from "@repo/module/host";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { handlersSeen, jobAttempts, onSite, openSite, siteOf } from "../support/studio.ts";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2040-01-03T12:00:00Z") }));
afterEach(() => vi.useRealTimers());

const object = () => env.OBJECT.get(env.OBJECT.idFromName("site"));
const alarm = () => runInDurableObject(object(), (_, { storage }) => storage.getAlarm());
const visit = () => exports.default.fetch(new Request("https://runtime/studio/"));
const startAgain = () =>
  runInDurableObject(object(), (_, state) => state.abort("It ends.")).catch(() => undefined);

async function wake() {
  const at = await alarm();
  if (at === null) throw new Error("The site has no alarm.");
  vi.setSystemTime(Math.max(Date.now(), at));
  using waitUntil = await runInDurableObject(object(), (_, state) => vi.spyOn(state, "waitUntil"));
  expect(await runDurableObjectAlarm(object())).toBe(true);
  // The alarm returns while jobs are running. Each job can append more work to this list.
  for (const [work] of waitUntil.mock.calls) await work;
}

async function wakeBefore(until: number) {
  for (let at = await alarm(); at !== null && at < until; at = await alarm()) {
    await wake();
  }
}

const siteJobVersion = payloadVersion(runHandler.payloadSchema);
const often = siteOf({
  handlers: {
    jobs: [{ name: "often", cron: "* * * * *" }],
    actions: [],
    reports: [],
    events: [],
    workflows: [],
  },
});
const makeDue = (at: number) =>
  rows("UPDATE pakshi_schedules SET next_at = ? WHERE name = 'site.often'", at);

async function goLive(definition = often) {
  await openSite(definition);
  await wake();
  expect(
    await rows(
      "SELECT id FROM pakshi_jobs WHERE state = 'running' OR (state = 'waiting' AND attempts = 0)",
    ),
  ).toEqual([]);
}

it("runs a scheduled job when no one visits the site", async () => {
  await goLive();
  await makeDue(Date.now() + 5_000);
  await visit();
  expect(await alarm()).toBe(Date.now() + 5_000);
  await wake();
  expect(await handlersSeen()).toEqual(["job:often"]);
});

it("keeps an idle site's housekeeping within one minute each night", async () => {
  let backupAt: number | undefined;
  Object.assign(env, {
    BACKUPS: {
      async create() {
        backupAt = Date.now();
      },
    },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(env, "BACKUPS");
  });
  await goLive(siteOf({ accounts: { join: "anyone", signInWith: ["email"], fields: {} } }));

  await wake();
  const night = Date.now();
  expect(night).toBeGreaterThanOrEqual(Date.parse("2040-01-04T00:00:00Z"));
  expect(night).toBeLessThan(Date.parse("2040-01-04T06:00:00Z"));
  expect(backupAt).toBe(night);
  await wakeBefore(night + 60_000);
  expect(await alarm()).toBe(night + 86_400_000);
});

it("delivers a restored job due at the epoch on the next alarm", async () => {
  await goLive();
  const { post } = await openDeployer();
  const job = `INSERT INTO pakshi_jobs (id, name, payload_version, payload, due_at, revision)
    VALUES ('ever', 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', 0, 'r')`;
  expect((await post("/deploy/database", JSON.stringify({ batch: [{ sql: job }] }))).ok).toBe(true);
  expect(await alarm()).toBeLessThan(Date.now() + 60_000);
  await wake();
  expect(await jobAttempts()).toEqual([{ handler: "job:often", run: "ever" }]);
});

it("checks only the blocked jobs that a release would wake", async () => {
  await goLive(siteOf({}));
  const { post, get } = await openDeployer();
  const prepare = async (definition: typeof often) => {
    const result = await post("/deploy/prepare", JSON.stringify(definition));
    return (await result.json<{ release: number }>()).release;
  };
  const activate = (release: number) => post("/deploy/activate", JSON.stringify({ release }));
  const earlier = await prepare(siteOf({}));
  const compatible = await prepare(often);
  const missing = await prepare(siteOf({}));
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload_version, payload, revision, state, release)
      VALUES ('held', 'site.run', ?, '{"handler":"job:often","input":{}}', 'r', 'blocked_release', ?)`,
    siteJobVersion,
    compatible,
  );

  expect((await activate(earlier)).status).toBe(200);
  const probe = await onSite(whichReleasePath, undefined, missing);
  expect(probe.status).toBe(422);
  expect(await probe.json()).toMatchObject({
    release: missing,
    refused: expect.stringContaining("job:often"),
  });
  expect((await activate(missing)).status).toBe(422);
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: earlier });

  expect((await activate(compatible)).status).toBe(200);
  await wake();
  expect(await jobAttempts()).toEqual([{ handler: "job:often", run: "held" }]);
});

it("delivers every overdue job once even while visitors keep arriving", async () => {
  await goLive();
  const ids = Array.from({ length: 60 }, (_, index) => `late ${index}`);
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload_version, payload, due_at, revision)
      SELECT value, 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', ?, value
      FROM json_each(?)`,
    Date.now() - 120_000,
    JSON.stringify(ids),
  );
  await visit();
  const next = await alarm();
  for (let i = 0; i < 10; i++) {
    vi.setSystemTime(Date.now() + 50);
    await visit();
    expect(await alarm()).toBe(next);
  }
  await wake();
  expect((await jobAttempts()).map(({ run }) => run).sort()).toEqual(ids.toSorted());
});

it("retries an interrupted job after its lease and retry delay", async () => {
  await goLive();
  const expires = Date.now() + 60_000;
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload_version, payload, lease_until, attempts, revision, state)
      VALUES ('cut off', 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', ?, 1, 'r', 'running')`,
    expires,
  );
  await makeDue(Date.now() + 3_600_000);
  await startAgain();
  await visit();

  await wakeBefore(expires + 20_000);
  expect(await jobAttempts()).toEqual([]);
  await wakeBefore(expires + 60_000);
  expect(await jobAttempts()).toEqual([{ handler: "job:often", run: "cut off" }]);
});

it("keeps serving pages during a scheduling outage and delivers when storage recovers", async () => {
  await goLive();
  await makeDue(Date.now());
  await rows("ALTER TABLE pakshi_schedules RENAME TO away");
  await wake();
  expect(await alarm()).toBe(Date.now() + 60_000);
  const page = exports.default({ props: { door: "site", release: 1 } });
  expect((await page.fetch("https://site.example/pakshi/release")).status).toBe(200);
  await rows("ALTER TABLE away RENAME TO pakshi_schedules");
  await wake();
  expect(await handlersSeen()).toEqual(["job:often"]);
});

it("waits a minute before trying a schedule that could not save its job", async () => {
  await goLive();
  await rows(`CREATE TRIGGER full BEFORE INSERT ON pakshi_jobs
    BEGIN SELECT RAISE(ABORT, 'The database is full.'); END`);
  await makeDue(Date.now());
  await wake();
  expect(await alarm()).toBe(Date.now() + 60_000);
  expect(await handlersSeen()).toEqual([]);
  await rows("DROP TRIGGER full");
  await wake();
  expect(await handlersSeen()).toEqual(["job:often"]);
});

it("keeps visitors and jobs offline until the deployer completes a rewind", async () => {
  await goLive();
  await env.FILES.put("pakshi/rewind.json", "not a note");
  await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.put("pakshi/session", "another"),
  );
  await startAgain();
  const site = exports.default({ props: { door: "site", release: 1 } });
  const open = () => site.fetch("https://site.example/pakshi/release");
  expect((await open()).status).toBe(503);
  const { get, post } = await openDeployer();
  expect((await get("/deploy/status")).status).toBe(503);
  const note = { id: "two", wayBack: { bookmark: "today", at: 5 } };
  await env.FILES.put("pakshi/rewind.json", JSON.stringify(note));
  expect((await open()).status).toBe(503);
  expect((await get("/deploy/status")).status).toBe(200);
  expect((await post("/deploy/key", JSON.stringify({ duringRewind: false }))).status).toBe(422);
  await wake();
  expect(await handlersSeen()).toEqual([]);
  const end = { batch: [{ sql: "DROP TABLE pakshi_rewinding" }] };
  expect((await post("/deploy/database", JSON.stringify(end))).ok).toBe(true);
  expect((await open()).status).toBe(200);
});

it("holds scheduled jobs while offline and runs them after reactivation", async () => {
  await goLive();
  const { post } = await openDeployer();
  expect((await post("/deploy/rest", "")).ok).toBe(true);
  await makeDue(Date.now());
  await visit();
  await wake();
  expect(await handlersSeen()).toEqual([]);
  expect(await alarm()).toBeNull();
  await openSite(often);
  await wake();
  expect(await handlersSeen()).toEqual(["job:often"]);
});
