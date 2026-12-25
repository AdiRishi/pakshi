import { opensOf, type Opens } from "../../src/rules/opens.ts";
import type { NewPlan, RunningPlan } from "../../src/rules/taking-over.ts";

export const day = 86_400_000;
export const now = Date.parse("2027-03-11T09:00:00Z");
export const ann = { accountId: "ann", email: "ann@home.example" };
export const moment = { now, timeZone: "Europe/London", owns: {}, least: 30 };

type Written = Parameters<typeof opensOf>[0];
interface Differs {
  readonly opens?: Written;
  readonly record?: string;
  readonly amount?: number;
  readonly currency?: string;
  readonly every?: "month" | "year";
  readonly payer?: string;
}

const planOf = ({
  opens,
  record,
  amount = 1000,
  currency = "GBP",
  every = "month",
  payer = "ann",
}: Differs) => ({
  opens: opens ? opensOf(opens) : null,
  record: record === undefined ? null : { collection: "places", id: record },
  amount,
  currency,
  every,
  buyer: { accountId: payer, email: `${payer}@home.example` },
});

export const newPlan = ({
  creates = false,
  first = null,
  ...plan
}: Differs & { creates?: boolean; first?: number | null }): NewPlan => ({
  ...planOf(plan),
  creates,
  first,
});

/** A plan that somebody pays, with 20 days left of the month that they paid for. */
export function running(
  id: string,
  {
    renews = true,
    failed = false,
    onItsWay = false,
    left = 20,
    ...plan
  }: Differs & { renews?: boolean; failed?: boolean; onItsWay?: boolean; left?: number } = {},
): RunningPlan {
  const until = now + left * day;
  const agreed = planOf(plan);
  return {
    ...agreed,
    id,
    renewsAs: id,
    renews,
    lastPaymentFailed: failed,
    paid: {
      opens: agreed.opens,
      every: agreed.every,
      calendar: { from: until, periods: 0 },
      from: until - (agreed.every === "month" ? 30 : 365) * day,
      until,
      worth: agreed.amount,
      onItsWay,
      buyer: agreed.buyer,
      currency: agreed.currency,
    },
  };
}

export const everything: Opens = { videos: ["all"] };
