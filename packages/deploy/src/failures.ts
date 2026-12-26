import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { type LogEvent, type LogFilter, type LogQuestion, readLogs } from "./cloudflare/logs.ts";
import { findWorker } from "./cloudflare/workers.ts";
import { NotDeployed } from "./site/errors.ts";
import { namesOf } from "./site/finding/names.ts";

const Text = Schema.optionalKey(Schema.String);
const Number = Schema.optionalKey(Schema.Finite);
/** What Pakshi writes, in both Workers. `packages/module/src/log/line.ts` has the names. */
const Line = Schema.Struct({
  level: Schema.String,
  what: Schema.String,
  request: Schema.NullOr(Schema.String),
  operation: Text,
  handler: Text,
  step: Text,
  job: Text,
  schedule: Text,
  route: Text,
  code: Text,
  outcome: Text,
  module: Text,
  doing: Text,
  status: Number,
  ms: Number,
  error: Text,
  at: Schema.optionalKey(Schema.Array(Schema.String)),
  message: Text,
});
const readObject = Schema.decodeUnknownOption(Line);
const readText = Schema.decodeUnknownOption(Schema.fromJsonString(Line));

/** One line of the log, for a person or a coding agent. */
export const LogLine = Schema.Struct({
  /** Milliseconds since 1970. */
  at: Schema.Finite,
  /** Whose code wrote it: that of the site, or Pakshi. */
  by: Schema.Literals(["site", "pakshi"]),
  isFailure: Schema.Boolean,
  /** Such as "A call failed", or what the site's own code wrote. */
  what: Schema.String,
  request: Schema.NullOr(Schema.String),
  /** What was asked for, or which part of the site's code ran. */
  operation: Schema.NullOr(Schema.String),
  /** The module that made the mistake, if another one had asked it, as in "shop, accounts.erased". */
  module: Schema.NullOr(Schema.String),
  /** The kind of the error, or the code of a refusal. */
  kind: Schema.NullOr(Schema.String),
  /** Where in the code. */
  place: Schema.NullOr(Schema.String),
  /** Only an error of the site's own code has one. */
  message: Schema.NullOr(Schema.String),
  /** How it ended, such as "200 in 12 ms". */
  ended: Schema.NullOr(Schema.String),
});
export type LogLine = typeof LogLine.Type;

export const Failures = Schema.Struct({
  failures: Schema.Array(LogLine),
  /** How many there are in the last so many hours. */
  total: Schema.Int,
  hours: Schema.Int,
});
type Failures = typeof Failures.Type;

const describeEnd = ({ status, outcome, ms }: typeof Line.Type) => {
  const how = status ?? outcome;
  if (how === undefined) return null;
  return ms === undefined ? String(how) : `${how} in ${ms} ms`;
};

/** The names of the two Workers of one site. */
export interface LogOfSite extends Pick<LogQuestion, "namespaces"> {
  readonly site: string;
  readonly runtime: string;
}

const lineOf =
  ({ runtime }: LogOfSite) =>
  (event: LogEvent): LogLine => {
    const {
      timestamp,
      source,
      $metadata: { service, message },
    } = event;
    const by = service === runtime ? "pakshi" : "site";
    const found = Option.getOrUndefined(Option.orElse(readObject(source), () => readText(source)));
    if (!found) {
      const text = message ?? (Schema.is(Schema.String)(source) ? source : JSON.stringify(source));
      return {
        at: timestamp,
        by,
        isFailure: true,
        what: text,
        request: null,
        operation: null,
        module: null,
        kind: null,
        place: null,
        message: null,
        ended: null,
      };
    }
    const { operation, handler, step, job, schedule, route } = found;
    const ran = [handler, step].filter((part) => part !== undefined).join(", ");
    return {
      at: timestamp,
      by,
      isFailure: found.level === "error",
      what: found.what,
      request: found.request,
      operation: operation ?? (ran || (job ?? schedule ?? route ?? null)),
      module: found.module ? `${found.module}, ${found.doing}` : null,
      kind: found.error ?? found.code ?? null,
      place: found.at?.[0] ?? null,
      message: found.message ?? null,
      ended: describeEnd(found),
    };
  };

const hour = 3_600_000;
/** Cloudflare looks through less for a shorter time, and mostly somebody asks right after it. */
const reaches = [hour, 24 * hour, 7 * 24 * hour];

const read = Effect.fnUntraced(function* (log: LogOfSite, filter: LogFilter, reach: number) {
  const { site, runtime, namespaces } = log;
  const now = yield* Clock.currentTimeMillis;
  const events = yield* readLogs({
    workers: [site, runtime],
    ...(namespaces && { namespaces }),
    filter,
    from: now - reach,
    to: now,
  });
  return events.map(lineOf(log));
});

/** The last failures in a log, the newest first. */
export const failuresIn = Effect.fn("failuresIn")(function* (log: LogOfSite, most: number) {
  let last: Failures = { failures: [], total: 0, hours: 0 };
  for (const reach of reaches) {
    const found = yield* read(log, { key: "$metadata.level", value: "error" }, reach);
    last = { failures: found.slice(0, most), total: found.length, hours: reach / hour };
    if (found.length >= most) break;
  }
  return last;
});

/** All lines of one request or one job in a log, the first one first. */
export const requestIn = Effect.fn("requestIn")(function* (log: LogOfSite, request: string) {
  const found = yield* read(log, { key: "request", value: request }, 7 * 24 * hour);
  return found.toReversed();
});

/** The log of a site in its owner's account, where its two Workers have names of their own. */
const openLog = Effect.fnUntraced(function* (name: string) {
  const { site, runtime } = namesOf(name);
  if (!(yield* findWorker(runtime))) return yield* new NotDeployed({ site: name });
  return { site, runtime };
});

/** The last failures of a site, the newest first. */
export const readFailures = Effect.fn("readFailures")(function* (name: string, most: number) {
  return yield* failuresIn(yield* openLog(name), most);
});

/** All lines of one request or one job, the first one first. */
export const readRequest = Effect.fn("readRequest")(function* (name: string, request: string) {
  return yield* requestIn(yield* openLog(name), request);
});
