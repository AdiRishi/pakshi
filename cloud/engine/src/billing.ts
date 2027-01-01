import { type BillingReport, queryBilling } from "@repo/cloud-projects";
import { hour } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import {
  allocateCharge,
  measurements,
  type ProviderCharge,
  type ProviderKey,
  readProvider,
  recordProvider,
  usageWindows,
} from "@repo/module/usage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import type { Bindings } from "./bindings.ts";
import type { Assignment } from "./ownership.ts";

type Period = Pick<ProviderKey, "account" | "source" | "since" | "until">;
type Attempt = {
  at: number;
  usage: BillingReport["usage"]["status"];
  cost: BillingReport["cost"]["status"];
  conflicts: string[];
};
type Result = Effect.Success<ReturnType<typeof queryBilling>>["usage"];

function status(result: Result, previous: readonly ProviderKey[]) {
  if (typeof result === "string") return result;
  if (previous.some(({ metric, unit }) => result.get(metric)?.unit !== unit)) return "partial";
  return "complete";
}

const save = Effect.fnUntraced(function* (
  period: Period,
  at: number,
  previous: readonly ProviderKey[],
  kind: "usage" | "charge",
  result: Result,
) {
  const keys = previous.filter((key) => key.kind === kind);
  const state = status(result, keys);
  if (state !== "complete") {
    for (const key of keys) yield* recordProvider({ ...key, observedAt: at, status: state });
  } else if (typeof result !== "string") {
    for (const reading of result.values()) {
      const saved = yield* recordProvider({
        ...period,
        ...reading,
        observedAt: at,
        status: "complete",
      });
      if (saved !== "saved" && saved !== "replay") throw new Error("Invalid billing observation");
    }
  }
  return state;
});

function keysOf(storage: DurableObjectStorage, period: Period): ProviderKey[] {
  const { account, source, since, until } = period;
  const rows = storage.sql.exec<{
    metric: string;
    unit: string;
    kind: ProviderKey["kind"];
    currency: string;
  }>(
    `SELECT DISTINCT metric, unit, kind, currency FROM pakshi_provider_observations
      WHERE account = ? AND source = ? AND since = ? AND until = ? ORDER BY metric, kind`,
    account,
    source,
    since,
    until,
  );
  return Array.from(rows, (row) => ({ ...period, ...row }));
}

function previousPeriod(
  storage: DurableObjectStorage,
  period: Period,
  kind: "usage" | "charge",
  now: number,
) {
  const { account, source, since, until } = period;
  const [last] = storage.sql
    .exec<{ since: number; until: number }>(
      `SELECT since, until FROM pakshi_provider_observations
       WHERE account = ? AND source = ? AND kind = ? AND status = 'complete'
         AND until < ? AND until - since = ? AND observedAt <= ?
       ORDER BY until DESC LIMIT 1`,
      account,
      source,
      kind,
      until,
      until - since,
      now,
    )
    .toArray();
  return last ?? null;
}

const explain = Effect.fnUntraced(function* (
  storage: DurableObjectStorage,
  installation: string,
  charge: ProviderCharge,
  now: number,
) {
  const meter = Struct.keys(measurements).find((id) => {
    const definition = measurements[id];
    return (
      "provider" in definition &&
      definition.provider === charge.metric &&
      definition.unit === charge.unit
    );
  });
  if (!meter) return null;
  const { account, source, since, until } = charge;
  const { producer } = measurements[meter];
  const series = storage.sql.exec<{ project: string; preview: string }>(
    `SELECT DISTINCT project, preview FROM pakshi_usage
      WHERE installation = ? AND meter = ? AND producer = ? AND since < ? AND until > ?`,
    installation,
    meter,
    producer,
    until,
    since,
  );
  const periods = [];
  for (const { project, preview } of series) {
    const assignment = storage.kv.get<Assignment>(project);
    if (assignment?.state !== "active" || assignment.owner.since.getTime() > since) return null;
    const { projectId, organizationId, ownership } = assignment.owner;
    periods.push({
      scope: { installation, projectId, organizationId, ownership, previewId: preview || null },
      since,
      until,
      account,
      source,
      producer,
    });
  }
  if (!periods.length) return null;
  return yield* allocateCharge(charge, meter, periods, now).pipe(
    Effect.catchTag("UsageRangeInvalid", () => Effect.succeed(null)),
  );
});

export const billingReport = Effect.fn("billingReport")(function* (
  storage: DurableObjectStorage,
  env: Bindings,
  days: number,
  refresh: boolean,
) {
  if (!env.BILLING_TOKEN) return null;
  const at = yield* Clock.currentTimeMillis;
  const period = {
    account: env.ACCOUNT,
    source: "cloudflare",
    ...usageWindows(at, days).latestCompleted,
  };
  const result = refresh ? yield* queryBilling(period, env.BILLING_TOKEN) : null;
  const now = result ? yield* Clock.currentTimeMillis : at;
  const index = `provider:${period.source}:${period.account}:${period.since}:${period.until}`;
  const db = yield* Database;
  return yield* db.transaction(
    Effect.gen(function* () {
      let attempt = storage.kv.get<Attempt>(index);
      let keys = keysOf(storage, period);
      // A slower request must not undo a newer correction.
      if (result && (!attempt || at > attempt.at)) {
        const usage = yield* save(period, at, keys, "usage", result.usage);
        const cost = yield* save(period, at, keys, "charge", result.cost);
        const conflicts = [];
        if (typeof result.cost !== "string" && typeof result.usage !== "string") {
          for (const { metric, quantity } of result.cost.values())
            if (quantity !== null && result.usage.get(metric)?.quantity !== quantity)
              conflicts.push(metric);
        }
        attempt = { at, usage, cost, conflicts };
        storage.kv.put(index, attempt);
        keys = keysOf(storage, period);
      }
      const previous: Record<"usage" | "charge", BillingReport["usage"]["previous"]> = {
        usage: null,
        charge: null,
      };
      for (const kind of ["usage", "charge"] as const) {
        if (keys.some((key) => key.kind === kind)) continue;
        const last = previousPeriod(storage, period, kind, now);
        if (!last) continue;
        previous[kind] = last;
        keys.push(...keysOf(storage, { ...period, ...last }).filter((key) => key.kind === kind));
      }
      const usage = [];
      const cost = [];
      const fixedFees = [];
      for (const key of keys) {
        const reading = yield* readProvider(key, now, now - hour);
        const { observedAt, ageMs, metric, unit } = reading;
        if (observedAt === null || ageMs === null) continue;
        const stale = key.until !== period.until || reading.coverage !== "complete";
        const common = { observedAt, ageMs, metric, unit, stale };
        if (reading.kind === "usage") {
          if (reading.quantity !== null) usage.push({ ...common, quantity: reading.quantity });
        } else if (reading.amount !== null) {
          const charge = { ...common, amount: reading.amount, currency: reading.currency };
          if (key.kind === "fixedFee") fixedFees.push(charge);
          else if (key.kind === "charge") {
            const allocation =
              !stale &&
              attempt?.usage === "complete" &&
              attempt.cost === "complete" &&
              !attempt.conflicts.includes(metric)
                ? yield* explain(storage, env.INSTALLATION.prefix, key, now)
                : null;
            cost.push({ ...charge, allocation });
          }
        }
      }
      return {
        ...period,
        usage: { status: attempt?.usage ?? null, previous: previous.usage, rows: usage },
        cost: { status: attempt?.cost ?? null, previous: previous.charge, rows: cost },
        fixedFees,
      } satisfies BillingReport;
    }),
  );
});
