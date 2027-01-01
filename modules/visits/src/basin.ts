import { CloudflareProtocol, fromApiToken, Retry, T } from "@distilled.cloud/cloudflare";
import * as API from "@distilled.cloud/core/api";
import { strictly } from "@repo/definition/schema";
import { isDay } from "@repo/definition/time";
import type { ReportingObservation } from "@repo/module/usage";
import type { Pipeline } from "cloudflare:pipelines";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { visits } from "./contract.ts";
import { eventId, observation } from "./events.ts";
import { queryHistory } from "./history-query.ts";
import {
  type Dimension,
  type Event,
  eventOf,
  InconsistentTotals,
  reportOf,
  type Window,
  windowOf,
} from "./report.ts";
import type { VisitsBinding } from "./runtime.ts";

export interface Basin {
  readonly VISITS_STREAM: Pipeline<
    Event & { site: string; event_id: string; schema_version: number; ingested_ms: number }
  >;
  readonly BASIN_ACCOUNT: string;
  readonly BASIN_BUCKET: string;
  readonly BASIN_READ_TOKEN: string;
}

export interface Scope {
  readonly site: string;
}

const scope = Schema.decodeUnknownSync(
  Schema.Struct({
    site: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/u)),
  }),
);
const readEvent = Schema.decodeUnknownSync(Schema.NullOr(observation), strictly);
const readPeriod = Schema.decodeUnknownSync(visits.operations.look.input.fields.period);
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const complete = Schema.optionalKey(Schema.Literal(false));
// The Basin SQL data endpoint is absent from the generated Cloudflare operations.
const execute = API.make(() => ({
  input: Schema.Struct({
    account: Schema.String.pipe(T.Label()),
    bucket: Schema.String.pipe(T.Label()),
    query: Schema.String,
  }).pipe(
    T.Http({ method: "POST", uri: "/api/v1/accounts/{account}/basin-sql/query/{bucket}" }),
    T.Host("https://api.sql.cloudflarestorage.com"),
  ),
  output: Schema.Struct({ rows: Schema.Array(Schema.Unknown) }),
  protocol: CloudflareProtocol,
  retry: Retry.Retry,
}));
const response = Schema.decodeUnknownEffect(
  Schema.Struct({
    success: Schema.Literal(true),
    truncated: complete,
    errors: Schema.optionalKey(Schema.Array(Schema.Never)),
    result: Schema.Struct({
      rows: Schema.Array(Schema.Unknown),
      truncated: complete,
      metrics: Schema.optionalKey(Schema.Struct({ truncated: complete })),
    }),
  }),
);
const readDays = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      site: Schema.String,
      local_day: Schema.String.check(Schema.makeFilter(isDay)),
      first_zone: Schema.String,
      last_zone: Schema.String,
      latest: count,
      invalid: Schema.Literal(0),
      views: count,
      visits: count,
      referred: count,
      located: count,
    }),
  ),
);
const readRank = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      site: Schema.String,
      name: Schema.NonEmptyString,
      hits: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ).check(Schema.isMaxLength(10)),
);

type RequestSql = (url: string, options: RequestInit) => Promise<Response>;

/** The operator binds the site once. No site name or SQL comes through either RPC. */
export function basin(
  env: Basin,
  props: Scope,
  now: () => number,
  request: RequestSql,
  observe?: (observation: ReportingObservation) => void,
): VisitsBinding {
  const { site } = scope(props);
  const { BASIN_ACCOUNT: account, BASIN_BUCKET: bucket, BASIN_READ_TOKEN: token } = env;
  async function query(signal: AbortSignal, sql: string) {
    if (!token || !account || !bucket || !env.VISITS_STREAM)
      throw new Error("Missing Basin reader configuration.");
    const run = Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      // The SDK unwraps result. A successful, truncated envelope cannot support a report.
      const checked = HttpClient.tap(client, (answer) =>
        Effect.orDie(Effect.flatMap(answer.json, response)),
      );
      return yield* execute({ account, bucket, query: sql }).pipe(
        Retry.none,
        Effect.provideService(HttpClient.HttpClient, checked),
      );
    }).pipe(
      Effect.provide(
        Layer.merge(fromApiToken({ apiToken: Redacted.make(token) }), FetchHttpClient.layer),
      ),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(FetchHttpClient.Fetch, (url, options) => {
        observe?.({ kind: "query", at: now() });
        return request(url instanceof Request ? url.url : url.toString(), options ?? {});
      }),
    );
    return (await Effect.runPromise(run, { signal })).rows;
  }

  async function read(window: Window, signal: AbortSignal) {
    const { start, end, first, until } = window;
    // The first schema has no IDs. Two identical legacy views can be distinct.
    const source = (from: string, to: string) => {
      const range = `FROM "default"."visits" WHERE site = '${site}' AND local_day >= '${from}' AND local_day < '${to}' AND (event_kind IS NULL OR event_kind IN ('page.view', 'check'))`;
      const fields =
        "site, local_day, time_zone, observed_ms, route, page_view, arrival, referrer, referred, country, located, event_kind, campaign, anonymous_id, account_key";
      return `FROM (
        SELECT event_id, schema_version, ${fields} ${range} AND schema_version IS NULL
        UNION ALL
        SELECT DISTINCT event_id, schema_version, ${fields} ${range} AND schema_version IS NOT NULL
      ) traffic`;
    };
    const days = readDays(
      await query(
        signal,
        `SELECT site, local_day, MIN(time_zone) AS first_zone,
        MAX(time_zone) AS last_zone, MAX(observed_ms) AS latest, SUM(page_view) AS views,
        COUNT(event_id) - COUNT(DISTINCT event_id) + SUM(CASE
          WHEN schema_version IS NULL AND event_id IS NULL THEN 0
          WHEN schema_version IN (2, 3) AND event_id <> '' THEN 0 ELSE 1 END) AS invalid,
        SUM(arrival) AS visits, SUM(referred) AS referred, SUM(located) AS located
        ${source(start, end)}
        GROUP BY site, local_day ORDER BY local_day LIMIT 800`,
      ),
    );
    if (
      days.length >= 800 ||
      new Set(days.map((day) => day.local_day)).size !== days.length ||
      days.some(
        (day) =>
          day.site !== site ||
          day.local_day < start ||
          day.local_day >= end ||
          day.visits > day.views ||
          day.referred > day.visits ||
          day.located > day.visits,
      )
    )
      throw new Error("Invalid daily traffic totals.");
    const current = days.filter((day) => day.local_day >= first && day.local_day < until);
    async function rank(column: Dimension, measure: "views" | "referred" | "located") {
      if (!current.some((day) => day[measure] > 0)) return [];
      const rows = readRank(
        await query(
          signal,
          `SELECT site, ${column} AS name, COUNT(*) AS hits
          ${source(first, until)} WHERE page_view = 1 AND ${column} <> ''
          GROUP BY site, ${column} ORDER BY hits DESC, ${column} LIMIT 10`,
        ),
      );
      if (rows.some((row) => row.site !== site)) throw new Error("Invalid ranking scope.");
      return rows.map(({ name, hits }) => ({ name, count: hits }));
    }
    const [route, country, referrer] = await Promise.all([
      rank("route", "views"),
      rank("country", "located"),
      rank("referrer", "referred"),
    ]);
    return reportOf(window, days, { route, country, referrer });
  }

  return {
    async collect(view, zone, occurredAt) {
      const at = now();
      const input = readEvent(view);
      const event = eventOf(input, zone, occurredAt ?? at);
      const batch = [
        { site, ...event, event_id: eventId(input), schema_version: 3, ingested_ms: at },
      ];
      await env.VISITS_STREAM.send(batch);
      observe?.({
        kind: "accepted",
        at,
        bytes: new TextEncoder().encode(JSON.stringify(batch)).byteLength,
      });
    },
    explore(input, zone, identity) {
      const signal = AbortSignal.timeout(18_000);
      return queryHistory(site, input, zone, now(), identity, (sql) => query(signal, sql));
    },
    async look(period, zone) {
      const window = windowOf(readPeriod(period), zone, now());
      const signal = AbortSignal.timeout(18_000);
      try {
        return await read(window, signal);
      } catch (error) {
        // A file can become visible between the daily totals and the top-ten queries.
        if (!(error instanceof InconsistentTotals) || signal.aborted) throw error;
        return read(window, signal);
      }
    },
  };
}
