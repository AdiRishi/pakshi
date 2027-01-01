import { strictly } from "@repo/definition/schema";
import { minute } from "@repo/definition/time";
import { job } from "@repo/module/contract";
import { Call, defineModule, doing, log, nightly } from "@repo/module/runtime";
import type { ReportingObservation } from "@repo/module/usage";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { type Period, type Report, type View, visits } from "./contract.ts";
import { coverageFor } from "./coverage.ts";
import { interaction, type Observation } from "./events.ts";
import { eventOf, missing, windowOf } from "./report.ts";
import { simulation } from "./simulation.ts";

export interface VisitsBinding {
  collect(
    view: Observation | null,
    timeZone: string,
    occurredAt?: number,
  ): Promise<void | readonly ReportingObservation[]>;
  look(
    period: Period,
    timeZone: string,
  ): Promise<Report & { readonly observations?: readonly ReportingObservation[] }>;
}

export class Traffic extends Context.Service<
  Traffic,
  {
    readonly send: (view: Observation | null, timeZone: string, now: number) => Effect.Effect<void>;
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

export const liveVisits = (site: string | undefined, binding?: VisitsBinding) =>
  Layer.effect(
    Traffic,
    Effect.gen(function* () {
      if (!site || !binding)
        return Traffic.of({
          send: () => Effect.void,
          read: (period, zone, now) =>
            Effect.succeed(missing(windowOf(period, zone, now), "disabled")),
        });

      const coverage = yield* coverageFor(site);
      const cache = new Map<Period, Report>();
      return Traffic.of({
        send: Effect.fnUntraced(function* (view, zone, now) {
          const sent = yield* Effect.tryPromise(() => binding.collect(view, zone, now)).pipe(
            Effect.timeout("10 seconds"),
            Effect.result,
          );
          // Only the zero-view checks are safe for the job queue to retry.
          if (view === null) {
            if (sent._tag === "Failure") return yield* Effect.die(sent.failure);
            yield* Effect.orDie(coverage.prune(zone, now));
          } else if (sent._tag === "Failure") {
            yield* log.warning("Visit delivery was not confirmed", sent.failure);
            yield* coverage
              .record(zone, now)
              .pipe(Effect.catch((error) => log.warning("Could not save the visit gap", error)));
          }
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

const send = Effect.fn("visits.collect")(function* (view: Observation | null) {
  const { release, browser, onlyReads } = yield* Call;
  if (browser?.preview || onlyReads) return;
  yield* (yield* Traffic).send(view, release.definition.timeZone, yield* Clock.currentTimeMillis);
});

const count = Effect.fnUntraced(function* ({ page, arrival, campaign }: View) {
  const { analytics } = (yield* Call).release.definition;
  yield* send({
    page,
    arrival,
    ...(campaign && analytics?.campaigns?.includes(campaign) && { campaign }),
  });
});

const track = Effect.fnUntraced(function* ({
  name,
  properties,
}: typeof visits.operations.track.input.Type) {
  const { release, after } = yield* Call;
  const events = release.definition.analytics?.events;
  const choices = events && Object.hasOwn(events, name) && events[name];
  if (!choices || Object.keys(choices).length !== Object.keys(properties).length) return;
  for (const [key, value] of Object.entries(properties)) {
    if (!Object.hasOwn(choices, key) || !choices[key]?.includes(value)) return;
  }
  const context = yield* Effect.context<Call | Traffic>();
  after(
    send({ kind: "custom", name, properties }).pipe(Effect.provide(context), Effect.ignoreCause),
  );
});

const look = Effect.fn("visits.look")(function* ({ period }: { readonly period: Period }) {
  const { timeZone } = (yield* Call).release.definition;
  return yield* (yield* Traffic).read(period, timeZone, yield* Clock.currentTimeMillis);
});

const readClick = Schema.decodeUnknownEffect(Schema.fromJsonString(interaction), strictly);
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
      const text = yield* request.text;
      const input = text.startsWith("{")
        ? yield* readClick(text)
        : yield* readCount({ page: text, arrival: null });
      if (input.page.startsWith("/pakshi/") || /[@%]/u.test(input.page)) return;
      if ("target" in input && !input.target.startsWith("#")) {
        const { analytics } = (yield* Call).release.definition;
        if (!analytics?.targets?.includes(input.target)) return;
      }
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
  handlers: { count, track, look },
  pages: beacons,
  whenLive: () => send(null),
  jobs: [doing(check, () => send(null))],
  schedules: (site) => [nightly(check, site)],
});
