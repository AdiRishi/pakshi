import { strictly } from "@repo/definition/schema";
import { job } from "@repo/module/contract";
import { Call, Database, defineModule, doing, nightly } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { type Period, type View, visits } from "./contract.ts";
import * as dashboards from "./dashboards.ts";
import { interaction, type Observation } from "./events.ts";
import { choice, forgetExpired, identify, retryPending, tables } from "./history.ts";
import { Traffic } from "./traffic.ts";

export { liveVisits, simulatedVisits, Traffic, type VisitsBinding } from "./traffic.ts";
export { analyticsLayer } from "./history.ts";

const send = Effect.fn("visits.collect")(function* (view: Observation | null) {
  const { release, browser, onlyReads } = yield* Call;
  if (browser?.preview || onlyReads) return;
  const now = yield* Clock.currentTimeMillis;
  const who = view && browser?.analytics ? yield* identify(now) : undefined;
  if (who === null) return;
  const event = view && who ? { ...view, ...who } : view;
  const delivery = (yield* Traffic).send(event, release.definition.timeZone, now);
  if (event && "kind" in event && event.kind === "custom")
    (yield* Call).after(delivery.pipe(Effect.asVoid, Effect.ignoreCause));
  else yield* delivery;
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
  const { release } = yield* Call;
  const events = release.definition.analytics?.events;
  const choices = events && Object.hasOwn(events, name) && events[name];
  if (!choices || Object.keys(choices).length !== Object.keys(properties).length) return;
  for (const [key, value] of Object.entries(properties)) {
    if (!Object.hasOwn(choices, key) || !choices[key]?.includes(value)) return;
  }
  yield* send({ kind: "custom", name, properties });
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
    yield* router.add(
      "POST",
      "/pakshi/visit/consent",
      choice.pipe(
        Effect.provideService(Traffic, traffic),
        Effect.provideService(Database, yield* Database),
      ),
    );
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
    tables,
    dashboards.tables,
    ["ALTER TABLE visits_gaps ADD COLUMN affects_traffic INTEGER NOT NULL DEFAULT 1"],
  ],
  backup: { without: ["visits_browsers", "visits_checkouts", "visits_pending"] },
  handlers: { count, track, look, ...dashboards.handlers },
  pages: beacons,
  whenLive: () => send(null),
  jobs: [
    // An outage must not extend how long the site keeps visitor histories.
    doing(check, () =>
      forgetExpired.pipe(Effect.andThen(send(null)), Effect.andThen(retryPending)),
    ),
  ],
  schedules: (site) => [nightly(check, site)],
});
