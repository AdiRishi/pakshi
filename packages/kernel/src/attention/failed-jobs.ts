import { SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { type FailedWork, payloadVersion, runHandler } from "@repo/module/host";
import {
  Call,
  Database,
  Jobs,
  mayDo,
  type Module,
  type Noticed,
  type ReadThing,
  staffRefusal,
  isOneOf,
  rowsOf,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";

const job = {
  payload_version: Schema.String,
  status: Schema.Literals(["retrying", "failed", "unconfirmed"]),
  name: Schema.String,
  payload: Schema.fromJsonString(Schema.Json),
  is_forgotten: Schema.BooleanFromBit,
};
const Failed = Schema.Struct({ ...job, id: Schema.String });
const readFailed = rowsOf(Failed);
/** All that failed of one kind. Everything else in it is that of the last one. */
const Listed = Schema.Struct({
  ...job,
  kind: Schema.String,
  times: Schema.fromJsonString(Schema.NonEmptyArray(Schema.Int)),
  ids: Schema.fromJsonString(Schema.NonEmptyArray(Schema.String)),
  can_run_again: Schema.BooleanFromBit,
  says: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  request: Schema.NullOr(Schema.String),
  failed_at: Schema.Int,
  saved_at: Schema.NullOr(Schema.Int),
});

/** For a job that only whoever built the site can make sense of. */
const unknown: FailedWork = {
  needs: "settings.edit",
  title: forStaff.said("job.unknown"),
  advice: forStaff.said("job.unknownAdvice"),
};

/** What it was about went with somebody who is erased. */
const forgotten: FailedWork = {
  needs: "settings.edit",
  title: forStaff.said("job.forgotten"),
};

const over = forStaff.said("job.over");
const goesOn = forStaff.said("job.goesOn");

const readHandler = Schema.decodeUnknownSync(runHandler.payloadSchema);

const explain = <Services>(
  modules: readonly Module<Services>[],
  { id, name, payload, payload_version, is_forgotten, status }: typeof Failed.Type,
) => {
  if (is_forgotten) return forgotten;
  const owner = modules.find(({ jobs, work = [] }) => {
    const request = jobs?.requests.get(name);
    if (request) return payloadVersion(request.payloadSchema) === payload_version;
    return work.some((one) => one.name === name && one.payloadVersion === payload_version);
  });
  if (!owner) return unknown;
  const work = owner.explainJob?.(name, payload) ?? unknown;
  if (status !== "unconfirmed") return work;
  const { handler } = readHandler(payload);
  return {
    ...work,
    title: forStaff.said("job.restoredWebhook", {
      name: handler.slice("webhook:".length),
      reference: id.slice(-12),
    }),
  };
};

interface FailedJob {
  readonly shown: Noticed;
  /** The handler, the job or the workflow, such as "event:order.paid:Send the ticket". */
  readonly kind: string;
  readonly count: number;
  readonly emailDetail: Said;
  /** When the first and the last of them failed. */
  readonly since: number;
  readonly at: number;
  readonly request: string | null;
  readonly isQuiet: boolean;
}

/** As many lines as somebody reads, and more kinds than usually break at once. */
const most = 20;

// Show each kind once before a second row of any kind, so one handler cannot hide the others.
export const findFailedJobs = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  { onlyGivenUp = false }: { readonly onlyGivenUp?: boolean } = {},
) {
  const { sql } = yield* Database;
  const { timeZone } = (yield* Call).release.definition;
  const many = new Map(modules.flatMap(({ explainMany = {} }) => Object.entries(explainMany)));
  const names = JSON.stringify([...many.keys()]);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Listed,
    // Beside a single `max`, SQLite takes the other columns from the row that has it.
    execute:
      () => sql`SELECT name, kind, payload, payload_version, is_forgotten, can_run_again, status, says, request, saved_at,
          max(failed_at) AS failed_at, json_group_array(id) AS ids,
          json_group_array(failed_at) AS times
        FROM (SELECT *, coalesce(iif(name = ${runHandler._tag}, payload ->> 'handler', name), name)
            AS kind FROM pakshi_jobs_failed ${onlyGivenUp ? sql`WHERE status <> 'retrying'` : sql``})
        GROUP BY kind, payload_version, status, can_run_again, is_forgotten,
          iif(status = 'unconfirmed', id, NULL),
          iif(name IN (SELECT value FROM json_each(${names})), error || coalesce(says, ''), '')
        ORDER BY row_number() OVER (PARTITION BY kind ORDER BY max(failed_at) DESC),
          max(failed_at) DESC LIMIT ${most}`,
  });
  const rows = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
  const all = rows.map(
    ({
      ids,
      times,
      can_run_again: canRunAgain,
      status,
      says,
      request,
      failed_at,
      saved_at,
      kind,
      ...job
    }) => {
      const {
        needs,
        title,
        advice,
        isQuiet = false,
      } = explain(modules, { ...job, id: ids[0], status });
      const isOver = status !== "retrying";
      const delivery =
        status === "unconfirmed"
          ? forStaff.said("job.checkDelivery", {
              received: { moment: saved_at ?? failed_at, timeZone },
            })
          : null;
      const since = Math.min(...times);
      const ofMany = ids.length > 1 ? many.get(job.name)?.(ids.length) : undefined;
      const often =
        ids.length > 1
          ? forStaff.said("job.often", { count: ids.length, since: { moment: since, timeZone } })
          : "";
      const shown: Noticed = {
        needs,
        section: "problem",
        title: ofMany ?? title,
        detail:
          delivery ??
          [ofMany ? "" : often, isOver ? over : goesOn, says ?? advice ?? ""].filter(Boolean),
        count: null,
        at: failed_at,
        by: null,
        opens: null,
        ...(isOver ? { failedJobs: { ids, canRunAgain, request } } : undefined),
      };
      return {
        shown,
        kind,
        count: ids.length,
        emailDetail:
          delivery ??
          [
            ofMany ? "" : often,
            says ?? "",
            forStaff.said(canRunAgain ? "problems.again" : "problems.never"),
          ].filter(Boolean),
        since,
        at: failed_at,
        request,
        isQuiet,
      } satisfies FailedJob;
    },
  );
  return all.toSorted((one, other) => other.at - one.at);
});

/** The same for Studio, which shows all of them. */
export const failedJobs = <Services>(modules: readonly Module<Services>[]) =>
  Effect.map(findFailedJobs(modules), (all) => all.map(({ shown }) => shown));

/**
 * Those of these jobs that Pakshi has given up and that whoever asks can see. A colleague may have
 * tried some of them again already. It refuses if none is left.
 */
const givenUp = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  ids: readonly string[],
  toRun: boolean,
) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const jobs =
    yield* readFailed(sql`SELECT id, name, payload, payload_version, is_forgotten, status FROM pakshi_jobs_failed
    WHERE ${isOneOf(sql, "id", ids)} AND status <> 'retrying'
      AND ${toRun ? sql`can_run_again = 1` : sql`1`}`);
  const theirs = jobs.filter((job) => mayDo(staff, explain(modules, job).needs));
  if (theirs.length) return theirs.map(({ id }) => id);
  return yield* staffRefusal("not_found", forStaff.said("job.gone"));
});

export const runAgain = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  ids: readonly string[],
) {
  const jobs = yield* Jobs;
  yield* jobs.runAgain(yield* givenUp(modules, ids, true));
});

export const dismiss = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const these = isOneOf(sql, "id", yield* givenUp(modules, ids, false));
  // A restored staff retry may have reached its destination without a receipt in the snapshot.
  yield* sql`INSERT INTO pakshi_incoming (job_id, received_at)
    SELECT id, ${yield* Clock.currentTimeMillis} FROM pakshi_jobs_failed
    WHERE ${these} AND status = 'unconfirmed' ON CONFLICT DO NOTHING`;
  yield* sql`DELETE FROM pakshi_jobs_failed WHERE ${these}`;
});

const readIds = Schema.decodeUnknownOption(Schema.Struct({ ids: Schema.Array(Schema.String) }));

/** The jobs that somebody runs again or dismisses, for the activity log. */
export const jobThing = <Services>(modules: readonly Module<Services>[]): ReadThing<Database> =>
  Effect.fnUntraced(function* (input) {
    const { sql } = yield* Database;
    const { ids } = Option.getOrElse(readIds(input), () => ({ ids: [] }));
    const failed =
      yield* readFailed(sql`SELECT id, name, payload, payload_version, is_forgotten, status FROM pakshi_jobs_failed
      WHERE ${isOneOf(sql, "id", ids)}`);
    const jobs = new Map(failed.map((one) => [one.id, one]));
    return ids.map((id) => {
      const found = jobs.get(id);
      if (!found) return null;
      const { needs, title } = explain(modules, found);
      return { kind: "job", id, name: title, needs, fields: {} };
    });
  });
