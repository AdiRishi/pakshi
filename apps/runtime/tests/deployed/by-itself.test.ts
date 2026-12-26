import type { SiteDefinition } from "@repo/definition";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { siteOf } from "../support/studio.ts";

const bookings: Partial<SiteDefinition> = {
  collections: { bookings: { made: "records", fields: { name: { kind: "text" } } } },
};

async function goLive(definition: SiteDefinition) {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));
}

const seen = async () => (await env.SITE.fetch("https://site/seen")).json<string[]>();

const often = siteOf({
  handlers: {
    events: ["form.submitted"],
    jobs: [{ name: "often", cron: "* * * * *" }],
    actions: [],
    reports: [],
    workflows: [],
  },
});
const makeDue = (at: number) =>
  rows("UPDATE pakshi_schedules SET next_at = ? WHERE name = 'site.often'", at);

it("does its jobs when they are due, and nobody has to ask for it", async () => {
  await goLive(often);
  // Each module follows the release in a job, and the schedules are planned.
  await vi.waitFor(async () => {
    expect(await rows("SELECT name FROM pakshi_schedules WHERE name LIKE 'site.%'")).toHaveLength(
      1,
    );
    expect(await rows("SELECT name FROM pakshi_jobs WHERE due_at <= ?", Date.now())).toEqual([]);
  });
  await makeDue(Date.now() + 300);
  // Whatever anybody asks, the object looks when it has to wake.
  await exports.default.fetch(new Request("https://runtime/studio/"));
  await vi.waitFor(async () => expect(await seen()).toContain("job:often"), { timeout: 5000 });
});

const settled = () =>
  vi.waitFor(async () =>
    expect(await rows("SELECT id FROM pakshi_jobs WHERE attempts = 0 OR is_running")).toEqual([]),
  );
const object = () => env.OBJECT.get(env.OBJECT.idFromName("site"));
const alarm = async () =>
  (await runInDurableObject(object(), (_, { storage }) => storage.getAlarm())) ?? 0;
const visit = () => exports.default.fetch(new Request("https://runtime/studio/"));

it("has one minute of the night for everything that only has to happen some day", async () => {
  await goLive(siteOf({ accounts: { join: "anyone", signInWith: ["email"], fields: {} } }));
  await settled();
  const planned = await rows("SELECT DISTINCT next_at FROM pakshi_schedules");
  expect(planned).toHaveLength(1);
  // So the object of a site that nobody visits sleeps until then.
  await visit();
  expect(await alarm()).toBe(planned[0]?.["next_at"]);
});

it("does at once what a rewind or a restore has left as due since ever", async () => {
  await goLive(often);
  await settled();
  const before = (await seen()).length;
  const { post } = await openDeployer();
  const job = `INSERT INTO pakshi_jobs (id, name, payload, due_at, revision)
    VALUES ('ever', 'site.run', '{"handler":"job:often","input":{}}', 0, 'r')`;
  await post("/deploy/database", JSON.stringify({ batch: [{ sql: job }] }));
  await vi.waitFor(async () => expect((await seen()).length).toBeGreaterThan(before));
});

it("comes back for a job whose object ended during it, whoever visits first", async () => {
  await goLive(often);
  await settled();
  await rows("UPDATE pakshi_schedules SET next_at = ?", Date.now() + 3_600_000);
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload, due_at, attempts, revision, is_running)
      VALUES ('cut off', 'site.run', '{"handler":"job:often","input":{}}', ?, 1, 'r', 1)`,
    Date.now() + 40_000,
  );
  await runInDurableObject(object(), (_, state) => state.abort("It ends.")).catch(() => undefined);
  await visit();
  const next = await alarm();
  expect(next).toBeGreaterThan(Date.now());
  expect(next).toBeLessThan(Date.now() + 40_000);
});

it("asks to be called again while its database fails, and goes on afterwards", async () => {
  await goLive(often);
  await settled();
  await rows("ALTER TABLE pakshi_schedules RENAME TO away");
  await runInDurableObject(object(), (_, { storage }) => storage.setAlarm(Date.now()));
  await scheduler.wait(200);
  expect(await alarm()).toBeGreaterThan(Date.now() + 50_000);
  const page = exports.default({ props: { door: "site", release: 1 } });
  const release = new Request("https://site.example/pakshi/release");
  expect((await page.fetch(release)).status).toBe(200);
  await rows("ALTER TABLE away RENAME TO pakshi_schedules");
  const before = (await seen()).length;
  await makeDue(Date.now());
  await visit();
  await vi.waitFor(async () => expect((await seen()).length).toBeGreaterThan(before));
});

it("serves visitors while its note can't be read, and does no jobs until it can", async () => {
  await goLive(often);
  await settled();
  await env.FILES.put("pakshi/rewind.json", "not a note");
  const before = (await seen()).length;
  await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.put("pakshi/session", "another"),
  );
  await runInDurableObject(object(), (_, state) => state.abort("It ends.")).catch(() => undefined);
  await makeDue(Date.now());
  const site = exports.default({ props: { door: "site", release: 1 } });
  const open = async () =>
    (await site.fetch(new Request("https://site.example/pakshi/release"))).status;
  expect(await open()).toBe(200);
  await scheduler.wait(300);
  expect(await seen()).toHaveLength(before);
  const note = { id: "two", wayBack: { bookmark: "today", at: 5 } };
  await env.FILES.put("pakshi/rewind.json", JSON.stringify(note));
  await runInDurableObject(object(), (_, { storage }) => storage.setAlarm(Date.now()));
  await vi.waitFor(async () => expect(await open()).toBe(503));
  expect(await seen()).toHaveLength(before);
});

it("does nothing by itself while it is offline on Pakshi Cloud, until it is back", async () => {
  await goLive(often);
  await settled();
  const { post } = await openDeployer();
  await post("/deploy/rest", "");
  await makeDue(Date.now());
  const before = (await seen()).length;
  await exports.default.fetch(new Request("https://runtime/studio/"));
  await scheduler.wait(300);
  expect(await seen()).toHaveLength(before);
  await goLive(often);
  await vi.waitFor(async () => expect((await seen()).length).toBeGreaterThan(before), {
    timeout: 5000,
  });
});

it("answers nobody but a deployer when it finds itself at an earlier moment", async () => {
  await env.FILES.put(
    "pakshi/rewind.json",
    JSON.stringify({ id: "one", wayBack: { bookmark: "today", at: 5 } }),
  );
  await goLive(siteOf(bookings)).catch(() => undefined);
  const site = exports.default({ props: { door: "site", release: 1 } });
  expect((await site.fetch(new Request("https://site.example/pakshi/closed"))).status).toBe(503);
  expect(await rows("SELECT way_back, at FROM pakshi_rewinding")).toEqual([
    { way_back: "today", at: 5 },
  ]);
  const { post } = await openDeployer();
  // The old key would come back with the records if the rewind fails.
  expect((await post("/deploy/key", JSON.stringify({ duringRewind: false }))).status).toBe(422);
  const open = { batch: [{ sql: "DROP TABLE pakshi_rewinding" }] };
  await post("/deploy/database", JSON.stringify(open));
  expect((await site.fetch(new Request("https://site.example/pakshi/release"))).status).toBe(200);
});
