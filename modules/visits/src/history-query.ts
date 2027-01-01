import { strictly } from "@repo/definition/schema";
import { isDay } from "@repo/definition/time";
import * as Schema from "effect/Schema";

import { explore, explorationWindow } from "./explore.ts";
import { type Exploration, kinds, question, type Query } from "./questions.ts";

const nullable = Schema.NullOr(Schema.NonEmptyString);
const rows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      site: Schema.String,
      local_day: Schema.String.check(Schema.makeFilter(isDay)),
      time_zone: Schema.String,
      observed_ms: Schema.Int,
      route: Schema.String,
      event_kind: Schema.Literals([...kinds.literals, "custom", "check"]),
      event_name: nullable,
      properties: nullable,
      campaign: nullable,
      anonymous_id: nullable,
      account_key: nullable,
      currency: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
      amount_minor: Schema.NullOr(Schema.Int),
      country: Schema.String,
      referrer: Schema.String,
      hits: Schema.Int.check(Schema.isGreaterThan(0)),
      invalid: Schema.Literal(0),
    }),
  ),
);
const read = Schema.decodeUnknownSync(question, strictly);
const limit = 10_000;

export async function queryHistory(
  site: string,
  input: Query,
  zone: string,
  now: number,
  identity: boolean,
  execute: (sql: string) => Promise<readonly unknown[]>,
): Promise<Exploration> {
  const query = read(input);
  const window = explorationWindow(query, zone, now);
  if (!window) return { status: "outside_history", series: null };
  const { first, last, start, end } = window;
  const paths = query.cards.some((card) => card.kind !== "counts");
  const needs = (group: "page" | "country" | "referrer" | "campaign") =>
    paths ||
    query.cards.some(
      (card) => card.kind === "counts" && (card.by === group || card.match.filter?.by === group),
    );
  const fields = `site, local_day, time_zone, observed_ms, route, page_view, arrival, referrer,
    referred, country, located, event_id, schema_version, event_kind, event_name, properties,
    campaign, anonymous_id, account_key, order_id, amount_minor, currency`;
  const source = `FROM "default"."visits" WHERE site = '${site}'
    AND local_day BETWEEN '${start}' AND '${end}'`;
  // The two adjacent days establish coverage. Only selected days need event details.
  const inside = `local_day BETWEEN '${first}' AND '${last}'`;
  const dimensions = [
    "site",
    "local_day",
    "time_zone",
    "event_kind",
    "route",
    "referrer",
    "country",
    "event_name",
    "properties",
    "campaign",
    "currency",
    "anonymous_id",
    "account_key",
  ].join(", ");
  const identities =
    identity && paths
      ? `CASE WHEN ${inside} THEN anonymous_id END AS anonymous_id,
      CASE WHEN ${inside} THEN account_key END AS account_key,
      CASE WHEN ${inside} AND anonymous_id IS NOT NULL THEN event_id END AS occurrence`
      : "NULL AS anonymous_id, NULL AS account_key, NULL AS occurrence";
  const answer = await execute(`WITH deliveries AS (
      SELECT DISTINCT ${fields} ${source} AND schema_version IS NOT NULL
    ), observations AS (
      SELECT ${fields}, CASE WHEN schema_version IN (2, 3) AND event_id <> ''
        AND COUNT(*) OVER (PARTITION BY site, event_id) = 1 THEN 0 ELSE 1 END AS invalid FROM deliveries
      UNION ALL
      SELECT ${fields}, CASE WHEN event_id IS NULL THEN 0 ELSE 1 END AS invalid
        ${source} AND schema_version IS NULL
    ), selected AS (
      SELECT site, local_day, time_zone, observed_ms, invalid, ${identities},
        CASE WHEN NOT (${inside}) THEN 'check' WHEN event_kind IS NOT NULL THEN event_kind
          WHEN page_view = 1 THEN 'page.view' ELSE 'check' END AS event_kind,
        CASE WHEN ${inside} THEN ${needs("page") ? "route" : "''"} ELSE '' END AS route,
        CASE WHEN ${inside} THEN ${needs("referrer") ? "referrer" : "''"} ELSE '' END AS referrer,
        CASE WHEN ${inside} THEN ${needs("country") ? "country" : "''"} ELSE '' END AS country,
        CASE WHEN ${inside} THEN event_name END AS event_name,
        CASE WHEN ${inside} THEN properties END AS properties,
        CASE WHEN ${inside} THEN ${needs("campaign") ? "campaign" : "NULL"} END AS campaign,
        CASE WHEN ${inside} THEN currency END AS currency, amount_minor
      FROM observations
    )
    SELECT ${dimensions}, MAX(observed_ms) AS observed_ms, SUM(amount_minor) AS amount_minor,
      MAX(invalid) AS invalid, COUNT(*) AS hits
    FROM selected GROUP BY ${dimensions}, occurrence LIMIT ${limit + 1}`);
  if (answer.length > limit) return { status: "too_large", series: null };
  const facts = rows(answer);
  if (
    facts.some(
      (row) =>
        row.site !== site ||
        row.local_day < start ||
        row.local_day > end ||
        (row.event_kind === "custom" && (!row.event_name || !row.properties)),
    )
  )
    throw new Error("Invalid event history.");
  return explore(window, query.cards, facts, identity);
}
