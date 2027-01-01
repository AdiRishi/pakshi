import type { UsageReport } from "@repo/definition/schema";
import { readSiteUsage } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { withOwnSite } from "../with-site.ts";

type Report = typeof UsageReport.Type;
type Meter = Report["meters"][number];
const time = (at: number) => new Date(at).toISOString();

function quantity(value: Meter["today"] | NonNullable<Meter["change"]>, unit: string) {
  if ("total" in value) return value.total === null ? null : `${value.total} ${unit}`;
  return value.current === null ? null : `${value.current} ${unit} current, ${value.peak} peak`;
}

function reading(value: Meter["today"], unit: string, currency: string) {
  return [
    quantity(value, unit),
    value.coverage,
    value.stale && value.coverage !== "stale" && "stale",
    value.gap !== null && "restore gap",
    value.observedAt !== null && `oldest reading ${time(value.observedAt)}`,
    value.estimate ? `${value.estimate.amount} ${currency}` : "no estimate",
  ]
    .filter(Boolean)
    .join(", ");
}

function change({ change, unit }: Meter, currency: string) {
  if (!change) return "unavailable";
  return [quantity(change, unit), change.amount !== null && `${change.amount} ${currency}`]
    .filter(Boolean)
    .join(", ");
}

function describe(report: Report) {
  const { currency, restoredAt } = report;
  const period = (label: string, key: "today" | "latestCompleted" | "previousCompleted") => {
    const { since, until, subtotal } = report[key];
    return [
      `${label}  ${time(since)} through ${time(until - 1)}`,
      ...report.meters.map(
        (meter) => `  ${meter.label}  ${reading(meter[key], meter.unit, currency)}`,
      ),
      subtotal
        ? `  Estimated subtotal  ${subtotal.amount} ${currency}${subtotal.partial ? ", partial" : ""}${subtotal.stale ? ", stale" : ""}`
        : "  Estimated subtotal unavailable",
    ].join("\n");
  };
  return [
    "List-price estimates exclude allowances. Provider charges may differ.",
    ...(restoredAt === null ? [] : [`Last restore  ${time(restoredAt)}`]),
    period("Today so far", "today"),
    period("Latest completed period", "latestCompleted"),
    period("Previous completed period", "previousCompleted"),
    [
      "Change between completed periods",
      ...report.meters.map((meter) => `  ${meter.label}  ${change(meter, currency)}`),
    ].join("\n"),
  ].join("\n\n");
}

export const usage = ({ days }: { readonly days: number }) =>
  withOwnSite(
    ({ name }) => readSiteUsage(name, days),
    "This usage report is only available on standalone sites.",
  ).pipe(Effect.map((data) => ({ text: describe(data), data })));
