import { dayOf, minute } from "@repo/definition/values";
import { job } from "@repo/module/contract";
import { Call, defineModule, doing, log, nightly } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { type Period, type Report, type View, visits } from "./contract.ts";
import { eventOf, missing, windowOf, withGaps } from "./report.ts";
import { simulation } from "./simulation.ts";

export interface VisitsBinding {
  collect(view: View | null, timeZone: string): Promise<void>;
  look(period: Period, timeZone: string): Promise<Report>;
}

export class Traffic extends Context.Service<
  Traffic,
  {
    readonly send: (view: View | null, timeZone: string, now: number) => Effect.Effect<void>;
    readonly read: (period: Period, timeZone: string, now: number) => Effect.Effect<Report>;
  }
>()("@repo/visits/Traffic") {}

export const simulatedVisits = Layer.sync(Traffic, () => {
  const sample = simulation();
  return Traffic.of({
    send: (view, zone, now) => Effect.sync(() => sample.send(eventOf(view, zone, now))),
    read: (period, zone, now) => {
      const window = windowOf(period, zone, now);
      return Effect.try(() => sample.read(window)).pipe(
        Effect.orElseSucceed(() => missing(window, "unavailable")),
      );
    },
  });
});

export const liveVisits = (binding?: VisitsBinding) =>
  Layer.sync(Traffic, () => {
    const cache = new Map<Period, Report>();
    const gaps = new Set<string>();
    return Traffic.of({
      send: (view, zone, now) =>
        binding
          ? Effect.tryPromise(() => binding.collect(view, zone)).pipe(
              Effect.timeout("10 seconds"),
              Effect.catch((error) => {
                // Only the zero-view checks are safe for the job queue to retry.
                if (view === null) return Effect.die(error);
                const day = dayOf(now, zone);
                if (!gaps.has(day)) {
                  const { start } = windowOf("year", zone, now);
                  for (const lost of gaps) if (lost < start) gaps.delete(lost);
                  gaps.add(day);
                }
                return log.warning("Visit delivery was not confirmed", error);
              }),
            )
          : Effect.void,
      read: (period, zone, now) => {
        const window = windowOf(period, zone, now);
        if (!binding) return Effect.succeed(missing(window, "disabled"));
        const cached = cache.get(period);
        const ttl = cached?.status === "ready" ? 15 * minute : 3 * minute;
        if (
          cached &&
          cached.first === window.first &&
          cached.timeZone === zone &&
          now - cached.refreshedAt < ttl
        )
          return Effect.succeed(withGaps(cached, window, gaps));
        return Effect.tryPromise(() => binding.look(period, zone)).pipe(
          Effect.timeout("20 seconds"),
          Effect.map((report) => {
            cache.set(period, report);
            return withGaps(report, window, gaps);
          }),
          Effect.catch((error) =>
            Effect.as(
              log.warning("Visit reports are unavailable", error),
              missing(window, "unavailable"),
            ),
          ),
        );
      },
    });
  });

const send = Effect.fn("visits.collect")(function* (view: View | null) {
  const { release, browser, onlyReads } = yield* Call;
  if (browser?.preview || onlyReads) return;
  yield* (yield* Traffic).send(view, release.definition.timeZone, yield* Clock.currentTimeMillis);
});

const look = Effect.fn("visits.look")(function* ({ period }: { readonly period: Period }) {
  const { timeZone } = (yield* Call).release.definition;
  return yield* (yield* Traffic).read(period, timeZone, yield* Clock.currentTimeMillis);
});

const readCount = Schema.decodeUnknownEffect(visits.operations.count.input);
const beacons = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const traffic = yield* Traffic;
    const receive = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { headers } = request;
      if (
        headers["sec-fetch-site"] !== "same-origin" ||
        !(Number(headers["content-length"]) <= 8000)
      )
        return;
      const input = yield* readCount({ page: yield* request.text, arrival: null });
      yield* send(input);
    });
    yield* router.add(
      "POST",
      "/pakshi/visit",
      receive.pipe(
        Effect.provideService(Traffic, traffic),
        Effect.ignore,
        Effect.as(HttpServerResponse.empty()),
      ),
    );
  }),
);

const check = job("visits.check", {});
export const visitsModule = defineModule(visits, {
  migrations: [
    [
      `CREATE TABLE visits_gaps (
        site TEXT NOT NULL, local_day TEXT NOT NULL, time_zone TEXT NOT NULL, observed_at INTEGER NOT NULL,
        PRIMARY KEY (site, local_day, time_zone)) STRICT`,
    ],
  ],
  handlers: { count: send, look },
  pages: beacons,
  whenLive: () => send(null),
  jobs: [doing(check, () => send(null))],
  schedules: (site) => [nightly(check, site)],
});
