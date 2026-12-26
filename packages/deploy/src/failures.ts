import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { type LogEvent, type LogFilter, readLogs } from "./cloudflare/logs.ts";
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
export interface LogLine {
  /** Milliseconds since 1970. */
  readonly at: number;
  /** Whose code wrote it: that of the site, or Pakshi. */
  readonly by: "site" | "pakshi";
  readonly isFailure: boolean;
  /** Such as "A call failed", or what the site's own code wrote. */
  readonly what: string;
  readonly request: string | null;
  /** What was asked for, or which part of the site's code ran. */
  readonly operation: string | null;
  /** The module that made the mistake, if another one had asked it, as in "shop, accounts.erased". */
  readonly module: string | null;
  /** The kind of the error, or the code of a refusal. */
  readonly kind: string | null;
  /** Where in the code. */
  readonly place: string | null;
  /** Only an error of the site's own code has one. */
  readonly message: string | null;
  /** How it ended, such as "200 in 12 ms". */
  readonly ended: string | null;
}

const describeEnd = ({ status, outcome, ms }: typeof Line.Type) => {
  const how = status ?? outcome;
  if (how === undefined) return null;
  return ms === undefined ? String(how) : `${how} in ${ms} ms`;
};

const lineOf =
  (runtime: string) =>
  ({ timestamp, source, $metadata: { service, message } }: LogEvent): LogLine => {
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

const openLog = Effect.fnUntraced(function* (name: string) {
  const { site, runtime } = namesOf(name);
  if (!(yield* findWorker(runtime))) return yield* new NotDeployed({ site: name });
  const now = yield* Clock.currentTimeMillis;
  return (filter: LogFilter, reach: number) =>
    Effect.map(
      readLogs({ workers: [site, runtime], filter, from: now - reach, to: now }),
      (events) => events.map(lineOf(runtime)),
    );
});

interface Failures {
  readonly failures: readonly LogLine[];
  /** How many there are in the last so many hours. */
  readonly total: number;
  readonly hours: number;
}

/** The last failures of a site, the newest first. */
export const readFailures = Effect.fn("readFailures")(function* (name: string, most: number) {
  const read = yield* openLog(name);
  let last: Failures = { failures: [], total: 0, hours: 0 };
  for (const reach of reaches) {
    const found = yield* read({ key: "$metadata.level", value: "error" }, reach);
    last = { failures: found.slice(0, most), total: found.length, hours: reach / hour };
    if (found.length >= most) break;
  }
  return last;
});

/** All lines of one request or one job, the first one first. */
export const readRequest = Effect.fn("readRequest")(function* (name: string, request: string) {
  const read = yield* openLog(name);
  const found = yield* read({ key: "request", value: request }, 7 * 24 * hour);
  return found.toReversed();
});
