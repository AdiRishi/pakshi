import type { SiteDefinition } from "@repo/definition";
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

it("does nothing by itself while it is offline on Pakshi Cloud, until it is back", async () => {
  await goLive(often);
  await vi.waitFor(async () =>
    expect(await rows("SELECT id FROM pakshi_jobs WHERE attempts = 0 OR runner > ''")).toEqual([]),
  );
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
