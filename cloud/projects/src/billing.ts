import { queryUsage } from "@distilled.cloud/cloudflare/billing";
import { parseInstant } from "@repo/definition/time";
import { call, Cloudflare, Credentials } from "@repo/deploy/shared";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

type Window = { account: string; since: number; until: number };
type Metric = { metric: string; unit: string };
type Amount = { currency: string; amount: string };
type Allocation = {
  shares: readonly {
    projectId: string;
    previewId: string | null;
    quantity: number;
    amount: string;
  }[];
  unassigned: string;
};
type Snapshot<Row> = {
  /** When the selected period has no reading, these are the dates of the stale rows. */
  previous: Pick<Window, "since" | "until"> | null;
  status: "complete" | "empty" | "denied" | "unsupported" | "failed" | "partial" | null;
  rows: readonly Row[];
};
type Observation = Metric & { observedAt: number; ageMs: number; stale: boolean };
export type BillingReport = Window & {
  usage: Snapshot<Observation & { quantity: number | string }>;
  cost: Snapshot<Observation & Amount & { allocation: Allocation | null }>;
  fixedFees: readonly (Observation & Amount)[];
};

const decimal = (value: number) => BigDecimal.format(BigDecimal.fromNumberUnsafe(value));
const name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
const signedValue = Schema.Finite.check(
  Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
  Schema.makeFilter((value) => !decimal(value).includes("e")),
);
const count = signedValue.check(Schema.isGreaterThanOrEqualTo(0));
const row = Schema.Struct({
  billingAccountId: Schema.optional(Schema.NullOr(Schema.String)),
  chargePeriodStart: Schema.String,
  chargePeriodEnd: Schema.String,
  chargeCategory: Schema.Literal("Usage"),
  chargeFrequency: Schema.Literal("Usage-Based"),
  xBillableMetricId: name,
  consumedUnit: name,
  consumedQuantity: Schema.optional(Schema.NullOr(count)),
  billingCurrency: Schema.optional(Schema.NullOr(Schema.String)),
  billedCost: Schema.optional(Schema.NullOr(signedValue)),
});

type Reading = Metric &
  (
    | { kind: "usage"; quantity: number | string }
    | { kind: "charge"; currency: string; amount: string; quantity: number | null }
  );

const read = Effect.fnUntraced(function* (
  { account, since, until }: Window,
  metric: "usage" | "cost",
) {
  const result = yield* Effect.result(
    call({
      doing: "read account usage",
      permission: "Billing: Read",
      once: true,
      operation: queryUsage({
        accountId: account,
        metric,
        granularity: "PERIOD",
        timePeriod: { from: new Date(since).toISOString(), to: new Date(until).toISOString() },
      }),
      answer: Schema.Array(row),
    }).pipe(Effect.timeout("15 seconds")),
  );
  if (result._tag === "Failure") {
    const error = result.failure;
    if (error._tag === "TimeoutError") return "failed" as const;
    if (error._tag !== "CloudflareError" || error.status === 403) return "denied" as const;
    if (error.status === 400 || error.status === 404) return "unsupported" as const;
    return "failed" as const;
  }
  if (!result.success.length) return "empty" as const;
  const found = new Map<string, Reading>();
  for (const item of result.success) {
    const id = item.xBillableMetricId;
    // Without grouping Cloudflare can omit the account ID. The URL always selects one account.
    if (
      (item.billingAccountId != null && item.billingAccountId !== account) ||
      parseInstant(item.chargePeriodStart) !== since ||
      parseInstant(item.chargePeriodEnd) !== until ||
      found.has(id)
    )
      return "partial" as const;
    const unit = item.consumedUnit;
    const quantity = item.consumedQuantity;
    if (metric === "usage") {
      if (quantity == null) return "partial" as const;
      found.set(id, {
        metric: id,
        unit,
        kind: "usage",
        quantity: Number.isInteger(quantity) ? quantity : decimal(quantity),
      });
    } else {
      if (item.billingCurrency !== "USD" || item.billedCost == null) return "partial" as const;
      found.set(id, {
        metric: id,
        unit,
        kind: "charge",
        currency: item.billingCurrency,
        amount: decimal(item.billedCost),
        quantity: quantity ?? null,
      });
    }
  }
  return found;
});

/** A separate read-only sign-in. Deployment credentials never enter this layer. */
export const queryBilling = (window: Window, token: string) =>
  Effect.all({ usage: read(window, "usage"), cost: read(window, "cost") }, { concurrency: 2 }).pipe(
    Effect.provide(
      Cloudflare.layer.pipe(
        Layer.provide(
          Layer.merge(
            Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(token)) }),
            FetchHttpClient.layer,
          ),
        ),
      ),
    ),
  );
