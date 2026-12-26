import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call } from "./client.ts";

/** One of these names has this value. A comma stands between several values. */
export interface LogFilter {
  readonly key: string;
  readonly value: string;
}
export interface LogQuestion {
  /** The Workers that wrote it. */
  readonly workers: readonly string[];
  /** The dispatch namespaces that they are in. On Pakshi Cloud, both Workers of a site have one name. */
  readonly namespaces?: readonly string[];
  readonly filter: LogFilter;
  /** Milliseconds since 1970. */
  readonly from: number;
  readonly to: number;
}

const LogEvent = Schema.Struct({
  timestamp: Schema.Finite,
  /** An object if the Worker logged one, and else the text. */
  source: Schema.Union([Schema.String, Schema.JsonObject]),
  $metadata: Schema.Struct({
    service: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
  }),
  $workers: Schema.optional(Schema.Struct({ dispatchNamespace: Schema.optional(Schema.String) })),
});
export type LogEvent = typeof LogEvent.Type;

const Answer = Schema.Struct({
  events: Schema.optional(Schema.Struct({ events: Schema.optional(Schema.Array(LogEvent)) })),
});

/** The most that Cloudflare gives at once. */
const most = 2000;

/** What Workers have logged, the newest first. Cloudflare keeps it for seven days. */
export const readLogs = Effect.fn("readLogs")(function* ({
  workers,
  namespaces,
  filter: { key, value },
  from,
  to,
}: LogQuestion) {
  const { id } = yield* Account;
  const { events } = yield* call({
    doing: "read the logs of the site",
    permission: "Workers Observability: Read",
    method: "POST",
    path: at`/accounts/${id}/workers/observability/telemetry/query`,
    body: {
      // It wants a name, also for a question that nobody saved.
      queryId: "pakshi",
      view: "events",
      dry: true,
      limit: most,
      timeframe: { from, to },
      parameters: {
        // A site with traces has the spans of its requests there as well.
        datasets: ["cloudflare-workers"],
        filterCombination: "and",
        filters: [
          { key: "$metadata.service", operation: "in", type: "string", value: workers.join(",") },
          ...(namespaces
            ? [
                {
                  key: "$workers.dispatchNamespace",
                  operation: "in",
                  type: "string",
                  value: namespaces.join(","),
                },
              ]
            : []),
          { key, operation: "eq", type: "string", value },
        ],
      },
    },
    answer: Answer,
  });
  return (events?.events ?? []).toSorted((one, other) => other.timestamp - one.timestamp);
});
