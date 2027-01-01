import { day, epochMillis, hour } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import { recordProvider, recordUsage } from "@repo/module/usage";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const start = "2026-12-01T00:00:00.000Z";
const end = "2027-01-01T00:00:00.000Z";
const midnight = epochMillis(end);
const operator = "ada@acme.example";
const read = (refresh = true) => exports.default.readBilling(operator, 31, refresh);
const installation = () => env.USAGE.getByName("installation");

const requests = {
  BillingAccountId: env.ACCOUNT,
  ChargeCategory: "Usage",
  ChargeDescription: "Workers Standard Requests",
  ChargeFrequency: "Usage-Based",
  ChargePeriodStart: start,
  ChargePeriodEnd: end,
  ConsumedQuantity: 150_000,
  ConsumedUnit: "Requests",
  HostProviderName: "Cloudflare",
  InvoiceIssuerName: "Cloudflare",
  ServiceProviderName: "Cloudflare",
  x_BillableMetricId: "workers_standard_requests",
  x_BillableMetricName: "Workers Standard Requests",
};
const cost = { ...requests, BillingCurrency: "USD", BilledCost: 0.75 };

function provider(
  answer: (metric: string) => Response | Promise<Response>,
  from = start,
  to = end,
) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const body = await request.json<{ Metric: string }>();
    expect(request.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${env.ACCOUNT}/billable/usage`,
    );
    expect(request.method).toBe("POST");
    expect(request.headers.get("Authorization")).toBe("Bearer reader");
    expect(body).toEqual({
      Metric: expect.stringMatching(/^(usage|cost)$/u),
      Granularity: "PERIOD",
      TimePeriod: { From: from, To: to },
    });
    return answer(body.Metric);
  });
}

const ok = (...result: object[]) => Response.json({ success: true, errors: [], result });

const denied = () =>
  Response.json(
    { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
    { status: 403 },
  );

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(midnight);
  Object.assign(env, { BILLING_OPERATOR: operator, BILLING_TOKEN: "reader" });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(env, "BILLING_OPERATOR");
  Reflect.deleteProperty(env, "BILLING_TOKEN");
});

it("reads usage and USD costs only for the delegated operator over completed UTC days", async () => {
  provider((metric) => (metric === "usage" ? ok(requests) : ok(cost)));
  await expect((async () => exports.default.readBilling(operator, 32, true))()).rejects.toThrow(
    "SchemaError",
  );
  expect(await read()).toMatchObject({
    since: midnight - 31 * day,
    until: midnight,
    usage: {
      status: "complete",
      rows: [{ metric: "workers_standard_requests", quantity: 150000 }],
    },
    cost: { status: "complete", rows: [{ amount: "0.75", currency: "USD", allocation: null }] },
  });
  expect(await exports.default.readBilling("other@acme.example", 31, false)).toBeNull();
  Reflect.deleteProperty(env, "BILLING_TOKEN");
  expect(await read()).toBeNull();
});

it("keeps the last complete costs through denied, empty and partial replies and applies corrections", async () => {
  const other = {
    ...cost,
    x_BillableMetricId: "worker_cpu_ms",
    ConsumedUnit: "Milliseconds",
    BilledCost: 0.0000001,
  };
  let reply = () => ok(cost, other);
  let quantity = 0;
  provider((metric) =>
    metric === "usage" ? ok({ ...requests, ConsumedQuantity: quantity }) : reply(),
  );
  expect((await read())?.usage.rows).toMatchObject([{ quantity: 0 }]);
  await expect(
    runInDurableObject(installation(), (_, state) => state.abort("Restart")),
  ).rejects.toThrow("Restart");
  let now = midnight;
  for (const [status, next] of [
    ["denied", denied],
    ["empty", () => ok()],
    ["partial", () => ok({ ...cost, BilledCost: 0 })],
    ["partial", () => ok(other, { ...cost, ChargePeriodEnd: "2026-12-31T23:59:59.999Z" })],
    ["partial", () => ok(other, { ...cost, BillingAccountId: "abcdef0123456789abcdef0123456789" })],
    ["failed", () => new Response("offline", { status: 503 })],
  ] as const) {
    now += 500;
    vi.mocked(Date.now).mockReturnValue(now);
    reply = next;
    quantity++;
    expect(await read()).toMatchObject({
      usage: { status: "complete", rows: [{ quantity, stale: false }] },
      cost: {
        status,
        rows: [
          { amount: "0.0000001", stale: true, ageMs: now - midnight },
          { amount: "0.75", stale: true, ageMs: now - midnight },
        ],
      },
    });
  }
  vi.mocked(Date.now).mockReturnValue(now + 1);
  reply = () => ok(other, { ...cost, BilledCost: 0 });
  expect((await read())?.cost.rows[1]).toMatchObject({ amount: "0", stale: false });
  vi.mocked(Date.now).mockReturnValue(now + 2 * hour + 1);
  expect((await read(false))?.cost.rows[1]).toMatchObject({
    amount: "0",
    stale: true,
    ageMs: 2 * hour,
  });
});

it("keeps usage and charges on their original dates when only one refresh recovers after midnight", async () => {
  vi.mocked(Date.now).mockReturnValue(midnight + day - 1000);
  provider((metric) => (metric === "usage" ? ok(requests) : ok(cost)));
  await read();

  vi.mocked(Date.now).mockReturnValue(midnight + day + 1000);
  const from = "2026-12-02T00:00:00.000Z";
  const to = "2027-01-02T00:00:00.000Z";
  const previous = { since: epochMillis(start), until: midnight };
  const oldCost = {
    previous,
    rows: [{ amount: "0.75", ageMs: 2000, stale: true, allocation: null }],
  };
  expect(await read(false)).toMatchObject({
    since: epochMillis(from),
    until: epochMillis(to),
    usage: { status: null, previous, rows: [{ quantity: 150000, stale: true }] },
    cost: { status: null, ...oldCost },
  });
  expect(await exports.default.readBilling(operator, 7, false)).toMatchObject({
    usage: { rows: [] },
    cost: { rows: [] },
  });
  provider(
    (metric) =>
      metric === "usage"
        ? ok({
            ...requests,
            ChargePeriodStart: from,
            ChargePeriodEnd: to,
            ConsumedQuantity: 200000,
          })
        : denied(),
    from,
    to,
  );
  expect(await read()).toMatchObject({
    usage: { status: "complete", previous: null, rows: [{ quantity: 200000, stale: false }] },
    cost: { status: "denied", ...oldCost },
  });

  vi.mocked(Date.now).mockReturnValue(midnight + 2 * day);
  const nextFrom = "2026-12-03T00:00:00.000Z";
  const nextTo = "2027-01-03T00:00:00.000Z";
  provider(
    (metric) =>
      metric === "usage"
        ? ok()
        : ok({ ...cost, ChargePeriodStart: nextFrom, ChargePeriodEnd: nextTo, BilledCost: 1.25 }),
    nextFrom,
    nextTo,
  );
  expect(await read()).toMatchObject({
    usage: {
      status: "empty",
      previous: { since: epochMillis(from), until: epochMillis(to) },
      rows: [{ quantity: 200000, stale: true }],
    },
    cost: {
      status: "complete",
      previous: null,
      rows: [{ amount: "1.25", allocation: null, stale: false }],
    },
  });
});

it("never falls back to another account or provider source", async () => {
  await runInDurableObject(installation(), (_, state) => {
    const seed = Effect.gen(function* () {
      for (const [account, source] of [
        ["other", "cloudflare"],
        [env.ACCOUNT, "other"],
      ] as const) {
        yield* recordProvider({
          account,
          source,
          kind: "charge",
          metric: "storage",
          unit: "GB",
          since: epochMillis(start),
          until: midnight,
          observedAt: midnight,
          status: "complete",
          currency: "USD",
          amount: "30",
        });
      }
    });
    return Effect.runPromise(Effect.provide(seed, Database.layer(state.storage)));
  });
  vi.mocked(Date.now).mockReturnValue(midnight + day);
  expect((await read(false))?.cost).toMatchObject({ previous: null, rows: [] });
});

it("keeps fractional account units without inventing a price when the cost source is empty", async () => {
  provider((metric) =>
    metric === "usage"
      ? ok({
          ...requests,
          x_BillableMetricId: "stored",
          ConsumedUnit: "GB",
          ConsumedQuantity: 0.125,
        })
      : ok(),
  );
  expect(await read()).toMatchObject({
    usage: { rows: [{ metric: "stored", quantity: "0.125", unit: "GB" }] },
    cost: { status: "empty", rows: [] },
    fixedFees: [],
  });
});

it("retains charges beside a signed correction while rejecting a negative usage count", async () => {
  provider((metric) =>
    metric === "usage"
      ? ok({ ...requests, ConsumedQuantity: -1 })
      : ok(cost, {
          ...cost,
          x_BillableMetricId: "worker_cpu_ms",
          ConsumedUnit: "Milliseconds",
          BilledCost: -0.00125,
        }),
  );
  await read();
  expect(await read(false)).toMatchObject({
    usage: { status: "failed", rows: [] },
    cost: {
      status: "complete",
      rows: [
        { amount: "-0.00125", allocation: null },
        { amount: "0.75", allocation: null },
      ],
    },
  });
});

it("explains one account charge only with complete matching series and separates fixed fees", async () => {
  const since = midnight - day;
  const owner = {
    projectId: crypto.randomUUID(),
    organizationId: crypto.randomUUID(),
    ownership: 0,
    since: new Date(since),
  };
  await exports.default.updateUsageOwner(owner, { kind: "register" });
  const from = "2026-12-31T00:00:00.000Z";
  const scan = {
    ...requests,
    ChargePeriodStart: from,
    x_BillableMetricId: "basin.scanned",
    ConsumedUnit: "bytes",
    ConsumedQuantity: 3_000_000_000,
  };
  let billed = scan.ConsumedQuantity;
  let amount = 0.1;
  provider(
    (metric) =>
      metric === "usage"
        ? ok(scan)
        : ok({ ...scan, ConsumedQuantity: billed, BilledCost: amount, BillingCurrency: "USD" }),
    from,
  );
  const seed = (coverage: "partial" | "complete", version: number) =>
    runInDurableObject(installation(), (_, state) => {
      const readings = Effect.gen(function* () {
        for (const account of [env.ACCOUNT, "other"]) {
          yield* recordProvider({
            account,
            kind: "fixedFee",
            currency: "USD",
            amount: "25",
            source: "cloudflare",
            metric: "plan",
            unit: "month",
            since,
            until: midnight,
            status: "complete",
            observedAt: midnight,
          });
        }
        const { projectId, organizationId, ownership } = owner;
        for (const previewId of [null, "review"]) {
          const scope = {
            installation: env.INSTALLATION.prefix,
            projectId,
            organizationId,
            ownership,
            previewId,
          };
          yield* recordUsage(
            { scope, producer: "reporting", since, until: midnight },
            {
              meter: "analytics.scanned",
              unit: "bytes",
              total: 1_000_000_000,
              version,
              observedAt: midnight,
              coverage: previewId ? coverage : "complete",
            },
          );
        }
      });
      return Effect.runPromise(Effect.provide(readings, Database.layer(state.storage)));
    });
  await seed("partial", 1);
  const report = async (refresh: boolean) => exports.default.readBilling(operator, 1, refresh);
  expect(await report(true)).toMatchObject({
    cost: { rows: [{ amount: "0.1", allocation: null }] },
    fixedFees: [{ metric: "plan", amount: "25" }],
  });
  await seed("complete", 2);
  expect((await report(false))?.cost.rows[0]?.allocation).toMatchObject({
    shares: expect.arrayContaining([
      expect.objectContaining({ projectId: owner.projectId, previewId: null, amount: "0.03" }),
      expect.objectContaining({ projectId: owner.projectId, previewId: "review", amount: "0.03" }),
    ]),
    unassigned: "0.04",
  });
  vi.mocked(Date.now).mockReturnValue(midnight + 1);
  amount = -0.1;
  expect((await report(true))?.cost.rows).toMatchObject([{ amount: "-0.1", allocation: null }]);
  vi.mocked(Date.now).mockReturnValue(midnight + 2);
  amount = 0.1;
  billed = 4_000_000_000;
  expect((await report(true))?.cost.rows[0]?.allocation).toBeNull();
});

it("does not let a late answer replace a more recent provider correction", async () => {
  let release: (() => void) | undefined;
  provider(async (metric) => {
    if (metric === "usage") return ok(requests);
    if (release) return ok({ ...cost, BilledCost: 0.15 });
    const first = Promise.withResolvers<void>();
    release = first.resolve;
    await first.promise;
    return ok(cost);
  });
  const pending = read();
  // The mock fetch can only resume in the Durable Object that started it.
  const finish = await vi.waitUntil(() => release);
  vi.mocked(Date.now).mockReturnValue(midnight + 100);
  const correction = await read().finally(() => runInDurableObject(installation(), finish));
  const late = await pending;
  expect(correction?.cost.rows[0]?.amount).toBe("0.15");
  expect(late?.cost.rows[0]?.amount).toBe("0.15");
  expect((await read(false))?.cost.rows[0]?.amount).toBe("0.15");
});
