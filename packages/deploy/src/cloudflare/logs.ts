import { queryTelemetry } from "@distilled.cloud/cloudflare/observability";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call } from "./client.ts";

/** One of these names has this value. A comma stands between several values. */
export interface LogFilter {
  readonly key: string;
  readonly value: string;
}
export interface LogQuestion {
  /** The Workers that wrote it. */
  readonly workers: readonly string[];
  /** The dispatch namespaces that they are in. Workers in two of them can have the same name. */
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
    level: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
  }),
  $workers: Schema.optional(Schema.Struct({ dispatchNamespace: Schema.optional(Schema.String) })),
}).pipe(Schema.encodeKeys({ $metadata: "metadata", $workers: "workers" }));
export type LogEvent = typeof LogEvent.Type;

const Answer = Schema.Struct({
  events: Schema.optional(Schema.Struct({ events: Schema.optional(Schema.Array(LogEvent)) })),
});

const valueIn = ({ source, $metadata: { level } }: LogEvent, key: string) =>
  key === "$metadata.level"
    ? level
    : Schema.is(Schema.JsonObject)(source)
      ? source[key]
      : undefined;

/**
 * Whether a line is one that somebody asked for. Lines of one millisecond have one ID, also those of
 * other Workers, and Cloudflare gives all of them if one fits. So this keeps the lines of one site from
 * whoever looks after another.
 */
const isAskedFor =
  ({ workers, namespaces, filter: { key, value } }: LogQuestion) =>
  (event: LogEvent) => {
    const { service = "" } = event.$metadata;
    const namespace = event.$workers?.dispatchNamespace ?? "";
    const found = valueIn(event, key);
    return (
      workers.includes(service) &&
      (!namespaces || namespaces.includes(namespace)) &&
      (found === undefined || found === value)
    );
  };

/** The most that Cloudflare gives at once. */
const most = 2000;

/** What Workers have logged, the newest first. Cloudflare keeps it for seven days. */
export const readLogs = Effect.fn("readLogs")(function* (question: LogQuestion) {
  const {
    workers,
    namespaces,
    filter: { key, value },
    from,
    to,
  } = question;
  const { id } = yield* Account;
  const { events } = yield* call({
    doing: "read the logs of the site",
    permission: "Workers Observability: Read",
    operation: queryTelemetry({
      accountId: id,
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
    }),
    answer: Answer,
  });
  const found = (events?.events ?? []).filter(isAskedFor(question));
  return found.toSorted((one, other) => other.timestamp - one.timestamp);
});
