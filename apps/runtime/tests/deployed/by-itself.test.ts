import type { SiteDefinition } from "@repo/definition";
import { payloadVersion, runHandler } from "@repo/module/host";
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

/** An alarm rings a second later at the earliest. */
const soon = <Result>(check: () => Promise<Result>) => vi.waitFor(check, { timeout: 8000 });

const siteJobVersion = payloadVersion(runHandler.payloadSchema);
const often = siteOf({
  handlers: {
    events: ["form.submitted"].map((event) => ({ event, name: "Hear it" })),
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
  await soon(async () => {
    expect(await rows("SELECT name FROM pakshi_schedules WHERE name LIKE 'site.%'")).toHaveLength(
      1,
    );
    expect(await rows("SELECT name FROM pakshi_jobs WHERE due_at <= ?", Date.now())).toEqual([]);
  });
  await makeDue(Date.now() + 300);
  // Whatever anybody asks, the object looks when it has to wake.
  await exports.default.fetch(new Request("https://runtime/studio/"));
  await soon(async () => expect(await seen()).toContain("job:often"));
});

const settled = () =>
  soon(async () =>
    expect(
      await rows(
        "SELECT id FROM pakshi_jobs WHERE state = 'running' OR (state = 'waiting' AND attempts = 0)",
      ),
    ).toEqual([]),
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
  const job = `INSERT INTO pakshi_jobs (id, name, payload_version, payload, due_at, revision)
    VALUES ('ever', 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', 0, 'r')`;
  await post("/deploy/database", JSON.stringify({ batch: [{ sql: job }] }));
  await soon(async () => expect((await seen()).length).toBeGreaterThan(before));
});

it("does what is long overdue, also while somebody visits all the time", async () => {
  await goLive(often);
  await settled();
  // Its own schedule would add one if a minute begins meanwhile.
  await rows("UPDATE pakshi_schedules SET next_at = ?", Date.now() + 3_600_000);
  const before = (await seen()).length;
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload_version, payload, due_at, revision)
      SELECT 'late ' || value, 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', ?, value
      FROM json_each(?)`,
    Date.now() - 120_000,
    JSON.stringify(Array.from({ length: 60 }, (_, index) => index)),
  );
  // Each visit looks when the object has to wake.
  const until = Date.now() + 4000;
  while (Date.now() < until && (await seen()).length < before + 60) {
    await visit();
    await scheduler.wait(30);
  }
  expect((await seen()).length).toBe(before + 60);
});

it("comes back for a job whose object ended during it, whoever visits first", async () => {
  await goLive(often);
  await settled();
  await rows("UPDATE pakshi_schedules SET next_at = ?", Date.now() + 3_600_000);
  await rows(
    `INSERT INTO pakshi_jobs (id, name, payload_version, payload, lease_until, attempts, revision, state)
      VALUES ('cut off', 'site.run', '${siteJobVersion}', '{"handler":"job:often","input":{}}', ?, 1, 'r', 'running')`,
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
  await soon(async () => expect((await seen()).length).toBeGreaterThan(before));
});

it("rests between two tries of a schedule that can't start", async () => {
  await goLive(often);
  await settled();
  await rows(`CREATE TRIGGER full BEFORE INSERT ON pakshi_jobs
    BEGIN SELECT RAISE(ABORT, 'The database is full.'); END`);
  await makeDue(Date.now());
  await runInDurableObject(object(), (_, { storage }) => storage.setAlarm(Date.now() + 10));
  await scheduler.wait(1500);
  expect(await alarm()).toBeGreaterThan(Date.now() + 50_000);
  const before = (await seen()).length;
  await rows("DROP TRIGGER full");
  await runInDurableObject(object(), (_, { storage }) => storage.setAlarm(Date.now() + 10));
  await soon(async () => expect((await seen()).length).toBeGreaterThan(before));
});

it("shows nobody its records until it knows whether they are from an earlier time", async () => {
  await goLive(often);
  await settled();
  const before = (await seen()).length;
  await env.FILES.put("pakshi/rewind.json", "not a note");
  await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.put("pakshi/session", "another"),
  );
  await runInDurableObject(object(), (_, state) => state.abort("It ends.")).catch(() => undefined);
  const site = exports.default({ props: { door: "site", release: 1 } });
  const open = async () => {
    const answer = await site.fetch(new Request("https://site.example/pakshi/release"));
    return [answer.status, await answer.text()];
  };
  expect(await open()).toEqual([503, "This website is back in a moment. Please try again."]);
  // So no command can end the rewind before the site has heard of it.
  const { get } = await openDeployer();
  expect((await get("/deploy/status")).status).toBe(503);
  const note = { id: "two", wayBack: { bookmark: "today", at: 5 } };
  await env.FILES.put("pakshi/rewind.json", JSON.stringify(note));
  expect(await open()).toEqual([503, expect.stringContaining("records of this website")]);
  expect((await get("/deploy/status")).status).toBe(200);
  expect(await seen()).toHaveLength(before);
  const { post } = await openDeployer();
  const end = { batch: [{ sql: "DROP TABLE pakshi_rewinding" }] };
  await post("/deploy/database", JSON.stringify(end));
  expect((await open())[0]).toBe(200);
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
  await soon(async () => expect((await seen()).length).toBeGreaterThan(before));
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
