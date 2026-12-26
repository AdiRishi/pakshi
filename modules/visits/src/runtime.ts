import { dayOf } from "@repo/definition/values";
import { type InputOf, job } from "@repo/module/contract";
import {
  Call,
  Database,
  defineModule,
  doing,
  Limits,
  networkOf,
  nightly,
  rowsOf,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { visits } from "./contract.ts";

const readCount = Schema.decodeUnknownEffect(visits.operations.count.input);

const today = Effect.gen(function* () {
  return dayOf(yield* Clock.currentTimeMillis, (yield* Call).release.definition.timeZone);
});

const count = Effect.fnUntraced(function* ({ page, arrival }: InputOf<typeof visits, "count">) {
  const network = networkOf((yield* Call).visitor?.address ?? null);
  if (!(yield* (yield* Limits).take([{ name: ["visits", network], most: 120, minutes: 1 }])))
    return;
  const day = yield* today;
  const { sql, batch } = yield* Database;
  const add = (list: string, name = "", most?: number) => {
    // A page already in the list keeps its name even after the list fills up.
    const key =
      most === undefined
        ? sql`${name}`
        : sql`CASE
            WHEN EXISTS (SELECT 1 FROM pakshi_visits
              WHERE list = ${list} AND day = ${day} AND name = ${name}) THEN ${name}
            WHEN (SELECT count(*) FROM pakshi_visits
              WHERE list = ${list} AND day = ${day} AND name <> '') >= ${most} THEN ''
            ELSE ${name} END`;
    return sql`INSERT INTO pakshi_visits (list, day, name, count) VALUES (${list}, ${day}, ${key}, 1)
      ON CONFLICT DO UPDATE SET count = count + 1`;
  };
  const rows = [add("view"), add("page", page, 1000)];
  if (arrival) {
    rows.push(add("visit"), add("country", arrival.country));
    if (arrival.website) rows.push(add("website", arrival.website, 200));
  }
  yield* batch(rows);
});

/** Only the site's own router sends these. A beacon can add a view, never an arrival. */
const beacons = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<Database | Limits>();
    const receive = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { headers } = request;
      if (
        headers["sec-fetch-site"] !== "same-origin" ||
        Number(headers["content-length"] ?? Infinity) > 8000
      )
        return;
      if ((yield* Call).visitor?.preview) return;
      const page = yield* request.text;
      const input = yield* readCount({
        page,
        arrival: null,
      });
      yield* count(input);
    });
    yield* router.add(
      "POST",
      "/pakshi/visit",
      receive.pipe(
        Effect.provideContext(services),
        Effect.ignore,
        Effect.as(HttpServerResponse.empty()),
      ),
    );
  }),
);

const readDay = rowsOf(Schema.Struct({ day: Schema.String }));
const readPoint = rowsOf(
  Schema.Struct({ day: Schema.String, views: Schema.Int, visits: Schema.Int }),
);
const readItem = rowsOf(Schema.Struct({ name: Schema.String, count: Schema.Int }));

/** Calendar arithmetic on day names. No visit falls into a day of another time zone. */
function periodOf(period: InputOf<typeof visits, "look">["period"], day: string) {
  const length = { today: 1, week: 7, month: 30, year: 12 }[period];
  const step = (index: number) => {
    const date = new Date(day);
    if (period === "year") date.setUTCMonth(date.getUTCMonth() + index, 1);
    else date.setUTCDate(date.getUTCDate() + index + (period === "today" ? 1 : 0));
    return date.toISOString().slice(0, 10);
  };
  return { length, step, before: step(-2 * length), from: step(-length), until: step(0) };
}

const look = Effect.fnUntraced(function* ({ period }: InputOf<typeof visits, "look">) {
  const { sql } = yield* Database;
  const { length, step, before, from, until } = periodOf(period, yield* today);
  const rows = yield* readPoint(sql`SELECT
    ${period === "year" ? sql`substr(day,1,7) || '-01'` : sql`day`} AS day,
    sum(iif(list = 'view', count, 0)) AS views, sum(iif(list = 'visit', count, 0)) AS visits
    FROM pakshi_visits WHERE list IN ('view', 'visit') AND day >= ${before} AND day < ${until}
    GROUP BY 1 ORDER BY 1`);
  const [first] = yield* readDay(
    sql`SELECT day FROM pakshi_visits WHERE list = 'view' ORDER BY day LIMIT 1`,
  );
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const total = (start: string, end: string) =>
    rows
      .filter((row) => row.day >= start && row.day < end)
      .reduce((sum, row) => ({ views: sum.views + row.views, visits: sum.visits + row.visits }), {
        views: 0,
        visits: 0,
      });
  const points = Array.from({ length }, (_, index) => {
    const day = step(index - length);
    const earlier = step(index - 2 * length);
    return {
      day,
      visits: byDay.get(day)?.visits ?? 0,
      before:
        first && first.day < step(index - 2 * length + 1)
          ? (byDay.get(earlier)?.visits ?? 0)
          : null,
    };
  });
  const list = (name: string) =>
    readItem(sql`WITH ranked AS (
    SELECT name, sum(count) AS total, row_number() OVER (ORDER BY name = '', sum(count) DESC, name) AS place
    FROM pakshi_visits WHERE list = ${name} AND day >= ${from} AND day < ${until}
    GROUP BY name
  ) SELECT iif(place <= 10, name, '') AS name, sum(total) AS count FROM ranked
    GROUP BY 1 ORDER BY min(place)`);
  return {
    first: from,
    last: new Date(Date.parse(until) - 86_400_000).toISOString().slice(0, 10),
    now: total(from, until),
    before: first && first.day < from ? total(before, from) : null,
    points,
    pages: yield* list("page"),
    websites: yield* list("website"),
    countries: yield* list("country"),
  };
});

const forget = job("visits.forget", {});

export const visitsModule = defineModule(visits, {
  migrations: [
    [
      `CREATE TABLE pakshi_visits (
        list TEXT NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL, count INTEGER NOT NULL,
        PRIMARY KEY (list, day, name)) STRICT, WITHOUT ROWID`,
    ],
  ],
  handlers: { count, look },
  pages: beacons,
  jobs: [
    doing(forget, () =>
      Effect.gen(function* () {
        const { sql } = yield* Database;
        const { before } = periodOf("year", yield* today);
        yield* sql`DELETE FROM pakshi_visits
          WHERE list IN ('view', 'visit', 'page', 'country', 'website') AND day < ${before}`;
      }),
    ),
  ],
  schedules: (site) => [nightly(forget, site)],
});
