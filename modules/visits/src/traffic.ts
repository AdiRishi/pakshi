import { addDays, minute } from "@repo/definition/time";
import { log } from "@repo/module/runtime";
import type { ReportingObservation } from "@repo/module/usage";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Period, Report } from "./contract.ts";
import { coverageFor } from "./coverage.ts";
import type { Observation } from "./events.ts";
import type { Exploration, Query } from "./questions.ts";
import { eventOf, missing, windowOf } from "./report.ts";
import { simulation } from "./simulation.ts";

export interface VisitsBinding {
  collect(
    view: Observation | null,
    timeZone: string,
    occurredAt?: number,
  ): Promise<void | readonly ReportingObservation[]>;
  explore(
    query: Query,
    timeZone: string,
    identity: boolean,
  ): Promise<Exploration & { readonly observations?: readonly ReportingObservation[] }>;
  look(
    period: Period,
    timeZone: string,
  ): Promise<Report & { readonly observations?: readonly ReportingObservation[] }>;
}

export class Traffic extends Context.Service<
  Traffic,
  {
    readonly site: string | null;
    readonly send: (
      view: Observation | null,
      timeZone: string,
      now: number,
    ) => Effect.Effect<boolean>;
    readonly explore: (
      query: Query,
      timeZone: string,
      identity: boolean,
      now: number,
    ) => Effect.Effect<Exploration>;
    readonly read: (period: Period, timeZone: string, now: number) => Effect.Effect<Report>;
  }
>()("@repo/visits/Traffic") {}

export const simulatedVisits = Layer.sync(Traffic, () => {
  const sample = simulation();
  return Traffic.of({
    site: "simulation",
    explore: (query, zone, identity, now) =>
      Effect.try(() => sample.analyse(query, zone, identity, now)).pipe(
        Effect.orElseSucceed(() => ({ status: "unavailable", series: null }) as const),
      ),
    send: (view, zone, now) =>
      Effect.sync(() => {
        sample.send(eventOf(view, zone, now));
        return true;
      }),
    read: (period, zone, now) => {
      const window = windowOf(period, zone, now);
      return Effect.try(() => sample.read(window)).pipe(
        Effect.orElseSucceed(() => missing(window, "unavailable")),
      );
    },
  });
});

export const liveVisits = (site: string | undefined, binding?: VisitsBinding) =>
  Layer.effect(
    Traffic,
    Effect.gen(function* () {
      if (!site || !binding)
        return Traffic.of({
          site: null,
          explore: () => Effect.succeed({ status: "disabled", series: null }),
          send: () => Effect.succeed(false),
          read: (period, zone, now) =>
            Effect.succeed(missing(windowOf(period, zone, now), "disabled")),
        });

      const coverage = yield* coverageFor(site);
      const cache = new Map<Period, Report>();
      return Traffic.of({
        site,
        explore: Effect.fnUntraced(
          function* (query, zone, identity) {
            const result = yield* Effect.tryPromise(() =>
              binding.explore(query, zone, identity),
            ).pipe(Effect.timeout("20 seconds"));
            if (!result.series) return result;
            const gaps = yield* coverage.gaps(query.first, addDays(query.last, 1), zone, "events");
            if (!gaps.some((gap) => gap.first <= query.last && gap.last >= query.first))
              return result;
            return {
              ...result,
              status: "partial" as const,
              mixedTimeZones: result.mixedTimeZones || gaps.some((gap) => gap.timeZone !== zone),
            };
          },
          Effect.orElseSucceed(() => ({ status: "unavailable", series: null }) as const),
        ),
        send: Effect.fnUntraced(function* (view, zone, now) {
          const sent = yield* Effect.tryPromise(() => binding.collect(view, zone, now)).pipe(
            Effect.timeout("10 seconds"),
            Effect.result,
          );
          if (view === null) {
            if (sent._tag === "Failure") return yield* Effect.die(sent.failure);
            yield* Effect.orDie(coverage.prune(zone, now));
          } else if (sent._tag === "Failure") {
            yield* log.warning("Visit delivery was not confirmed", sent.failure);
            // Confirmed events have a separate retry queue.
            if ("arrival" in view || "target" in view || view.kind === "custom")
              yield* coverage
                .record(zone, now, "arrival" in view)
                .pipe(Effect.catch((error) => log.warning("Could not save the visit gap", error)));
          }
          return sent._tag === "Success";
        }),
        read: Effect.fnUntraced(function* (period, zone, now) {
          const window = windowOf(period, zone, now);
          const saved = cache.get(period);
          const cached =
            saved?.first === window.first && saved.timeZone === zone ? saved : undefined;
          const ttl = cached?.status === "ready" ? 15 * minute : 3 * minute;
          let report: Report;
          if (cached && cached.refreshedAt !== null && now - cached.refreshedAt < ttl) {
            report = cached;
          } else {
            const read = yield* Effect.tryPromise(() => binding.look(period, zone)).pipe(
              Effect.timeout("20 seconds"),
              Effect.catch((error) =>
                Effect.as(log.warning("Visit reports are unavailable", error), null),
              ),
            );
            if (!read || read.status === "unavailable") {
              if (!cached) return missing(window, "unavailable");
              report = { ...cached, stale: true };
            } else {
              report = read;
            }
          }
          const shown = yield* coverage
            .apply(report, window)
            .pipe(
              Effect.catch((error) =>
                Effect.as(
                  log.warning("Visit coverage is unavailable", error),
                  missing(window, "unavailable"),
                ),
              ),
            );
          if (shown.refreshedAt !== null && !shown.stale) cache.set(period, shown);
          return shown;
        }),
      });
    }),
  );
