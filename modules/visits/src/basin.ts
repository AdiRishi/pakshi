import { strictly } from "@repo/definition/schema";
import { isDay } from "@repo/definition/values";
import type { Pipeline } from "cloudflare:pipelines";
import * as Schema from "effect/Schema";

import { visits } from "./contract.ts";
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
  readonly VISITS_STREAM: Pipeline<Event & { site: string }>;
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
const readView = Schema.decodeUnknownSync(Schema.NullOr(visits.operations.count.input), strictly);
const readPeriod = Schema.decodeUnknownSync(visits.operations.look.input.fields.period);
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const complete = Schema.optionalKey(Schema.Literal(false));
const response = Schema.decodeUnknownSync(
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
): VisitsBinding {
  const { site } = scope(props);
  const { BASIN_ACCOUNT: account, BASIN_BUCKET: bucket, BASIN_READ_TOKEN: token } = env;
  async function query(signal: AbortSignal, sql: string) {
    if (!token || !account || !bucket || !env.VISITS_STREAM)
      throw new Error("Missing Basin reader configuration.");
    const url = `https://api.sql.cloudflarestorage.com/api/v1/accounts/${encodeURIComponent(account)}/basin-sql/query/${encodeURIComponent(bucket)}`;
    const answer = await request(url, {
      method: "POST",
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql }),
      signal,
    });
    if (!answer.ok) throw new Error(`Basin SQL returned ${answer.status}.`);
    return response(await answer.json()).result.rows;
  }

  async function read(window: Window, signal: AbortSignal) {
    const { start, end, first, until } = window;
    const source = `FROM "default"."visits" WHERE site = '${site}'`;
    const days = readDays(
      await query(
        signal,
        `SELECT site, local_day, MIN(time_zone) AS first_zone,
        MAX(time_zone) AS last_zone, MAX(observed_ms) AS latest, SUM(page_view) AS views,
        SUM(arrival) AS visits, SUM(referred) AS referred, SUM(located) AS located
        ${source} AND local_day >= '${start}' AND local_day < '${end}'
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
          ${source} AND local_day >= '${first}' AND local_day < '${until}' AND ${column} <> ''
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
    collect(view, zone) {
      const event = eventOf(readView(view), zone, now());
      return env.VISITS_STREAM.send([{ site, ...event }]);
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
