import { recordRequest, recordPrice, recordUsage } from "@repo/module/usage";
import { createStaffClient } from "@repo/staff-client";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { inDatabase, rows } from "../support/database.ts";
import {
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  openStudio,
  siteOf,
} from "../support/studio.ts";
import { run, site } from "../support/usage.ts";

const today = Date.UTC(2040, 0, 2);
const hour = 3_600_000;
const now = today + 12 * hour;
const version = { id: crypto.randomUUID(), tag: "", timestamp: "2040-01-01T00:00:00Z" };
const school = siteOf({
  email: { from: "hello@site.example", provider: "site" },
  roles: { tutor: { label: "Tutor", can: ["people.read"] } },
});

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now }));
afterEach(() => {
  vi.useRealTimers();
  for (const key of ["VERSION", "SIMULATED", "DEPLOYERS", "VISITS", "VISITS_SITE"])
    Reflect.deleteProperty(env, key);
});

it("gives the standalone owner and deployer the same exact report without a search binding", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const owner = await openAsOwner();
  const since = Date.UTC(2040, 0, 1);
  await run(
    recordPrice({
      meter: "files.stored",
      unit: "byteMilliseconds",
      currency: "USD",
      version: "trial",
      effectiveAt: since,
      perUnit: "0.000000000000001",
    }),
  );
  await run(
    recordUsage(
      { scope: "local", producer: "inventory", since, until: today },
      {
        meter: "files.stored",
        unit: "bytes",
        version: 1,
        coverage: "complete",
        observedAt: today,
        current: 100_000_000,
        peak: 200_000_000,
        byteMilliseconds: 9_007_199_254_740_993n,
      },
    ),
  );
  const restoredAt = today + hour;
  await rows("INSERT INTO pakshi_restores VALUES ('rewind', ?, ?)", today, restoredAt);
  await inDatabase((sql) => recordRequest("search.remote", sql, restoredAt));
  const report = await owner.call("staff.usage", { days: 1 });
  expect((await owner.call("staff.me", {})).canReadUsage).toBe(true);
  expect(report).toMatchObject({
    currency: "USD",
    restoredAt,
    today: { since: today, until: now + 1, subtotal: null },
    latestCompleted: {
      since,
      until: today,
      subtotal: { amount: "9.007199254740993", partial: true },
    },
  });
  expect(
    report.meters.find(({ meter }) => meter === "files.stored")?.latestCompleted,
  ).toMatchObject({
    byteMilliseconds: "9007199254740993",
    estimate: { lines: [{ quantity: "9007199254740993" }] },
  });
  expect(report.meters.find(({ meter }) => meter === "search.remote")).toMatchObject({
    today: {
      total: 1,
      coverage: "partial",
      stale: true,
      observedAt: restoredAt + 1,
      gap: "rewind",
    },
    previousCompleted: { total: null, coverage: "unavailable", gap: "rewind" },
    change: null,
  });
  const response = await (await openDeployer()).post("/deploy/usage", JSON.stringify({ days: 1 }));
  expect(await response.json()).toEqual(report);
});

it("keeps the report private to owners and full deployers", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const owner = await openAsOwner();
  const tutor = await openAsColleague(owner, "Tom", "tutor");
  const preview = createStaffClient({ send: owner.send, asRole: () => "owner" });
  const input = { days: 7 };
  for (const reader of [tutor, preview]) {
    expect((await reader.call("staff.me", {})).canReadUsage).toBeUndefined();
    await expect(reader.call("staff.usage", input)).rejects.toMatchObject({ code: "not_allowed" });
  }
  await expect(openStudio().call("staff.usage", input)).rejects.toMatchObject({
    code: "signed_out",
  });
  expect(await (await askAsSite("staff.usage", input, null)).json()).toMatchObject({
    refused: { code: "invalid" },
  });
  const limited = await openDeployer(undefined, "backup");
  expect((await limited.post("/deploy/usage", JSON.stringify(input))).status).toBe(404);
});

it.each([
  { kind: "unidentified", bindings: {} },
  { kind: "malformed", bindings: { VERSION: { ...version, timestamp: 1 } } },
  { kind: "legacy hosted", bindings: { VERSION: { id: "release" } } },
  { kind: "hosted", bindings: { VERSION: version, DEPLOYERS: env.FILES } },
  { kind: "simulated", bindings: { VERSION: version, SIMULATED: "true" } },
])(
  "refuses the report for $kind deployments even with administrator credentials",
  async ({ bindings }) => {
    Object.assign(env, bindings);
    await openSite(school);
    const owner = await openAsOwner();
    expect((await owner.call("staff.me", {})).canReadUsage).toBeUndefined();
    await expect(owner.call("staff.usage", { days: 7 })).rejects.toMatchObject({
      code: "not_allowed",
    });
    const response = await (
      await openDeployer()
    ).post("/deploy/usage", JSON.stringify({ days: 7 }));
    expect(response.status).toBe(422);
  },
);

it("bounds the comparison before reading on both paths", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const owner = await openAsOwner();
  const deployer = await openDeployer();
  for (const days of [0, 1.5, 32]) {
    await expect(owner.call("staff.usage", { days })).rejects.toMatchObject({ code: "invalid" });
    expect((await deployer.post("/deploy/usage", JSON.stringify({ days }))).status).toBe(422);
  }
});

it("refuses usage before the first deployment creates its tables", async () => {
  Object.assign(env, { VERSION: version });
  const { post } = await openDeployer();
  const response = await post("/deploy/usage", JSON.stringify({ days: 1 }));
  expect(response.status).toBe(422);
  expect(await response.text()).toContain("Deploy");
});

it.each([
  { command: "restore", marker: "pakshi_restoring" },
  { command: "rewind", marker: "pakshi_rewinding" },
])("withholds incomplete usage until $command finishes", async ({ command, marker }) => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const { post } = await openDeployer();
  const report = () => post("/deploy/usage", JSON.stringify({ days: 1 }));
  await rows(`CREATE TABLE ${marker} (at INTEGER)`);
  const response = await report();
  expect(response.status).toBe(422);
  expect(await response.text()).toContain(`npx pakshi ${command}`);
  await rows(`DROP TABLE ${marker}`);
  expect((await report()).status).toBe(200);
});

it("counts accepted rows and query attempts without pricing the payload as a SQL scan", async () => {
  Object.assign(env, {
    VERSION: version,
    VISITS_SITE: "own-school",
    VISITS: {
      collect: async () => [{ at: now, kind: "accepted", bytes: 312 }],
      look: async () => ({ status: "unavailable", observations: [{ at: now, kind: "query" }] }),
    },
  });
  await openSite(school);
  const owner = await openAsOwner();
  await askAsSite("visits.count", { page: "/visits", arrival: null }, null, { guest: "one" });
  expect(await owner.call("visits.look", { period: "today" })).toMatchObject({
    status: "unavailable",
  });
  const report = await owner.call("staff.usage", { days: 1 });
  const reading = (id: string) => report.meters.find(({ meter }) => meter === id)?.today;
  expect(reading("analytics.events")).toMatchObject({ total: 1, coverage: "partial" });
  expect(reading("analytics.ingested")).toMatchObject({ total: 312, estimate: null });
  expect(reading("analytics.queries")).toMatchObject({ total: 1, estimate: null });
  expect(reading("analytics.scanned")).toMatchObject({ total: null, coverage: "unavailable" });
});

it("meters event reports, hides amounts from analysts and keeps the dashboard through a reader outage", async () => {
  let online = false;
  Object.assign(env, {
    VERSION: version,
    VISITS_SITE: "school",
    VISITS: {
      collect: async () => [],
      explore: async () => {
        if (!online) throw new Error("Reader unavailable");
        return {
          status: "partial",
          timeZone: "Europe/London",
          mixedTimeZones: false,
          linked: true,
          events: ["order.paid"],
          properties: [],
          refreshedAt: now,
          latestAt: now,
          series: [
            { rows: [{ label: "GBP", count: 1, paid: [{ $money: [3500, "GBP"] }] }], omitted: 0 },
          ],
          observations: [{ at: now, kind: "query" }],
        };
      },
    },
  });
  const roles = { analyst: { label: "Analyst", can: ["website.analytics"] } } as const;
  await openSite({
    ...school,
    payments: { currencies: { GBP: "stripe" } },
    roles,
  });
  const owner = await openAsOwner();
  const analyst = await openAsColleague(owner, "Analyst", "analyst");
  const query = {
    first: "2040-01-02",
    last: "2040-01-02",
    cards: [{ kind: "counts", by: "currency", match: { event: "order.paid" } }],
  } as const;
  await analyst.call("visits.save_dashboard", { dashboard: { name: "Sales", query } });
  expect(await analyst.call("visits.explore", { query })).toEqual({
    status: "unavailable",
    series: null,
  });
  online = true;
  expect(await owner.call("visits.explore", { query })).toMatchObject({
    series: [{ rows: [{ paid: [{ $money: [3500, "GBP"] }] }] }],
  });
  expect(await analyst.call("visits.explore", { query })).toMatchObject({
    series: [{ rows: [{ paid: [{ $money: null }] }] }],
  });
  expect((await analyst.call("visits.dashboards", {})).saved).toMatchObject([
    { dashboard: { name: "Sales", query } },
  ]);
  const usage = await owner.call("staff.usage", { days: 1 });
  expect(usage.meters.find(({ meter }) => meter === "analytics.queries")?.today).toMatchObject({
    total: 2,
  });

  await openSite({ ...school, roles });
  expect(await analyst.call("visits.explore", { query })).toMatchObject({
    series: [{ rows: [{ count: 1, paid: [{ $money: null }] }] }],
  });
});

it("reports a standalone provider attempt and acceptance without the console or recipient details", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  using pending = await runInDurableObject(site(), (_, state) => vi.spyOn(state, "waitUntil"));
  const result = await askAsSite(
    "email.send",
    {
      to: "asha@home.example",
      subject: "Details",
      parts: [{ text: "Details" }],
      replyTo: null,
      unsubscribe: null,
      once: null,
      secret: false,
    },
    null,
  );
  expect(result.ok).toBe(true);
  await runDurableObjectAlarm(site());
  for (const [work] of pending.mock.calls) await work;
  const response = await (await openDeployer()).post("/deploy/usage", JSON.stringify({ days: 1 }));
  const report = await response.json();
  expect(JSON.stringify(report)).not.toContain("asha@home.example");
  expect(report).toMatchObject({
    meters: expect.arrayContaining([
      expect.objectContaining({
        meter: "email.attempted",
        today: expect.objectContaining({ total: 1 }),
      }),
      expect.objectContaining({
        meter: "email.accepted",
        today: expect.objectContaining({ total: 1 }),
      }),
    ]),
  });
});

it("counts actual originals, pending uploads, variants, nightly copies and SQLite separately", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const owner = await openAsOwner();
  const accepts = { image: false, types: null, maxMb: null };
  const original = await owner.upload(new File(["rain"], "rain.txt", { type: "text/plain" }), {
    accepts,
  });
  await owner.call("files.start_upload", {
    name: "song.mp3",
    type: "audio/mpeg",
    bytes: 80,
    modified: 1,
    accepts,
  });
  await env.FILES.put("files/" + original.id + "/320", "two");
  await env.FILES.put("pakshi/backups/2040-01-01.json", "night");
  await env.FILES.put("invoices/record.pdf", "independent");
  const report = await owner.call("staff.usage", { days: 1 });
  const sizes = Object.fromEntries(
    report.meters.map(({ meter, today }) => [meter, "current" in today && today.current]),
  );
  expect(sizes).toMatchObject({
    "files.stored": 4,
    "files.reserved": 80,
    "files.variants": 3,
    "backups.stored": 5,
  });
  expect(sizes["database.stored"]).toBeGreaterThan(0);
  expect(sizes).not.toHaveProperty("builds.stored");
});

it("logs which error kept the storage report from refreshing without its message", async () => {
  Object.assign(env, { VERSION: version });
  await openSite(school);
  const owner = await openAsOwner();
  const lines: unknown[] = [];
  using _log = vi.spyOn(console, "warn").mockImplementation((line) => void lines.push(line));
  using _outage = vi
    .spyOn(env.FILES, "list")
    .mockRejectedValue(new TypeError("files/asha-rao could not be listed"));
  await owner.call("staff.usage", { days: 1 });
  expect(lines).toContainEqual(
    expect.objectContaining({
      what: expect.stringContaining("storage"),
      error: "TypeError",
      at: expect.any(Array),
    }),
  );
  expect(JSON.stringify(lines)).not.toContain("asha-rao");
});
