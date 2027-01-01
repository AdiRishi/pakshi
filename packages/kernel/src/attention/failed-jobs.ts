import { SaidSchema } from "@repo/definition/schema";
import { type AttentionItem, type FailedWork, payloadVersion, runHandler } from "@repo/module/host";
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
import type { SqlClient } from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { forStaff } from "../texts/staff/index.ts";
import { batchSize, failureIds, type FailurePosition } from "./contract.ts";

const identity = {
  id: Schema.String,
  revision: Schema.String,
  attempts: Schema.Int,
  request: Schema.NullOr(Schema.String),
  failed_at: Schema.Int,
  status: Schema.Literals(["retrying", "failed", "unconfirmed"]),
};
const reference = Schema.fromJsonString(Schema.Struct(identity));
const failureId = Schema.encodeSync(reference);
const readKeys = Schema.decodeUnknownOption(Schema.Array(reference));

const Failed = Schema.Struct({
  ...identity,
  name: Schema.String,
  payload: Schema.fromJsonString(Schema.Json),
  is_forgotten: Schema.BooleanFromBit,
  can_run_again: Schema.BooleanFromBit,
  payload_version: Schema.String,
});
const readFailed = rowsOf(Failed);
const readListed = Schema.decodeUnknownSync(
  Schema.Struct({
    ...Failed.fields,
    quantity: Schema.Int,
    since: Schema.Int,
    kind: Schema.String,
    error: Schema.NullOr(Schema.String),
    says: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
    saved_at: Schema.NullOr(Schema.Int),
  }),
);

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
  { id, name, payload, payload_version, is_forgotten, can_run_again, status }: typeof Failed.Type,
) => {
  if (is_forgotten) return forgotten;
  const owner = modules.find(({ jobs, work = [], failures }) => {
    const request =
      jobs?.requests.get(name) ?? (!can_run_again && failures?.find(({ _tag }) => _tag === name));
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

type FailureNotice = Noticed &
  Pick<AttentionItem, "failedJobs"> & { nextFailures?: FailurePosition };

interface Group {
  readonly position: FailurePosition;
  readonly latest: ReturnType<typeof readListed>;
  readonly work: FailedWork;
  readonly ids: [string, ...string[]];
  count: number;
  since: number;
}

const pageSize = 20;
const idsPerList = 200;

export const jobKind = (sql: SqlClient) =>
  sql`coalesce(iif(name = ${runHandler._tag}, payload ->> 'handler', NULL), name)`;

function groupKey(job: ReturnType<typeof readListed>, work: FailedWork) {
  const { kind, status, payload_version, is_forgotten, can_run_again, error } = job;
  return JSON.stringify([
    kind,
    work.needs,
    status,
    payload_version,
    is_forgotten,
    can_run_again,
    error,
    error === null ? null : job.says,
  ]);
}

// Actions precede automatic retries. Within each, show one of each kind before repeats.
const follows = (position: FailurePosition, after: FailurePosition) =>
  position.rank > after.rank ||
  (position.rank === after.rank &&
    (position.at < after.at || (position.at === after.at && position.id < after.id)));

const grouped = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  many: ReadonlyMap<string, NonNullable<Module["explainMany"]>[string]>,
  audience: "email" | "studio",
  after?: FailurePosition,
) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const forEmail = audience === "email";
  // Site handlers always need the same permission. Other modules may choose it
  // from the payload, so their failures must reach explain individually.
  const rows = sql`WITH ranked AS (
      SELECT rowid AS number, failed_at, row_number() OVER failures AS position,
        count(*) OVER failures AS quantity, min(failed_at) OVER failures AS since
      FROM pakshi_jobs_failed WHERE name = ${runHandler._tag} AND status <> 'unconfirmed'
        ${forEmail ? sql`AND status = 'failed'` : sql``}
      WINDOW failures AS (PARTITION BY payload ->> 'handler', payload_version, status, is_forgotten, can_run_again
        ORDER BY failed_at DESC, id DESC ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    ), batch AS (
      SELECT number, iif(position = 1, quantity, 0) AS quantity, since, failed_at
      FROM ranked WHERE position <= ${forEmail ? 1 : batchSize}
      UNION ALL
      SELECT rowid, 1, failed_at, failed_at FROM pakshi_jobs_failed
      WHERE (name <> ${runHandler._tag} OR status = 'unconfirmed')
        ${forEmail ? sql`AND status <> 'retrying'` : sql``}
    )
    SELECT id, revision, name, payload, payload_version, is_forgotten, can_run_again,
      status, attempts, says, request, batch.failed_at, saved_at, quantity, since,
      iif(name IN (SELECT value FROM json_each(${JSON.stringify([...many.keys()])})), error, NULL) AS error,
      ${jobKind(sql)} AS kind
    FROM batch JOIN pakshi_jobs_failed ON rowid = number
    ORDER BY batch.failed_at DESC, id DESC`;
  const groups = new Map<string, Group>();
  const seenKinds = new Set<string>();
  const skipped = new Set<string>();
  const ranks = new Map<number, number>();
  yield* Stream.runForEachArray(rows.stream, (chunk) =>
    Effect.sync(() => {
      for (const row of chunk) {
        const job = readListed(row);
        const work = explain(modules, job);
        if (forEmail ? work.isQuiet : !mayDo(staff, work.needs)) continue;
        const key =
          job.status === "unconfirmed" || many.get(job.name)?.separate(job.says)
            ? JSON.stringify(job.id)
            : groupKey(job, work);
        if (skipped.has(key)) continue;
        const group = groups.get(key);
        if (group) {
          group.count += job.quantity;
          group.since = job.since;
          if (!forEmail && group.ids.length < batchSize) group.ids.push(failureId(job));
        } else {
          const automatic = job.status === "retrying";
          const scope = JSON.stringify([job.kind, automatic, forEmail ? work.needs : null]);
          const rank = (automatic ? 2 : 0) + Number(seenKinds.has(scope));
          seenKinds.add(scope);
          const position = { rank, at: job.failed_at, id: job.id };
          const taken = ranks.get(rank) ?? 0;
          if (
            forEmail
              ? rank > 0 && groups.size >= pageSize
              : (after && !follows(position, after)) || taken > pageSize
          ) {
            skipped.add(key);
            continue;
          }
          ranks.set(rank, taken + 1);
          groups.set(key, {
            position,
            latest: job,
            work,
            ids: [failureId(job)],
            count: job.quantity,
            since: job.since,
          });
        }
      }
    }),
  );
  return [...groups.values()].toSorted((a, b) => a.position.rank - b.position.rank);
});

export const findFailedJobs = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  audience: "studio" | "email",
  after?: FailurePosition,
) {
  const { timeZone } = (yield* Call).release.definition;
  const many = new Map(modules.flatMap(({ explainMany = {} }) => Object.entries(explainMany)));
  const groups = yield* grouped(modules, many, audience, after);
  const page = audience === "studio" ? groups.slice(0, pageSize) : groups;
  const shared = page.filter(({ ids }) => ids.length > 1).length;
  const perGroup = shared ? 1 + Math.floor((idsPerList - page.length) / shared) : 1;
  return page.map(({ ids, count, since, work, latest, position }, index) => {
    const { needs, title, advice } = work;
    const {
      can_run_again: canRunAgain,
      status,
      says,
      request,
      failed_at,
      saved_at,
      kind,
      name,
    } = latest;
    if (ids.length > perGroup) ids.length = perGroup;
    const isOver = status !== "retrying";
    const delivery =
      status === "unconfirmed"
        ? forStaff.said("job.checkDelivery", {
            received: { moment: saved_at ?? failed_at, timeZone },
          })
        : null;
    const ofMany = count > 1 ? many.get(name)?.title(count) : undefined;
    const often =
      count > 1 ? forStaff.said("job.often", { count, since: { moment: since, timeZone } }) : "";
    const shown: FailureNotice = {
      ...(index === pageSize - 1 && groups.length > page.length && { nextFailures: position }),
      needs,
      section: "problem",
      title: ofMany ?? title,
      detail:
        delivery ??
        [ofMany ? "" : often, isOver ? over : goesOn, says ?? advice ?? ""].filter(Boolean),
      count,
      at: failed_at,
      by: null,
      opens: null,
      ...(isOver ? { failedJobs: { ids, canRunAgain, request } } : undefined),
    };
    return {
      shown,
      kind,
      emailDetail:
        delivery ??
        [
          ofMany ? "" : often,
          says ?? "",
          forStaff.said(canRunAgain ? "problems.again" : "problems.never"),
        ].filter(Boolean),
      at: failed_at,
    };
  });
});

export const failedJobs = <Services>(
  modules: readonly Module<Services>[],
  after?: FailurePosition,
) => Effect.map(findFailedJobs(modules, "studio", after), (all) => all.map(({ shown }) => shown));

const selected = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const keys = Option.getOrElse(readKeys(ids), () => []).map(({ id }) => id);
  const jobs = yield* readFailed(sql`SELECT id, revision, attempts, name, payload, payload_version,
      is_forgotten, status, request, can_run_again, failed_at FROM pakshi_jobs_failed
    WHERE ${isOneOf(sql, "id", keys)} AND status <> 'retrying'`);
  return new Map(jobs.map((job) => [failureId(job), job]));
});

const givenUp = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
  ids: readonly string[],
  toRun: boolean,
) {
  const { staff } = yield* Call;
  const jobs = yield* selected(ids);
  const allowed = ids.every((id) => {
    const job = jobs.get(id);
    return job && (!toRun || job.can_run_again) && mayDo(staff, explain(modules, job).needs);
  });
  if (!allowed || jobs.size !== ids.length)
    return yield* staffRefusal("not_found", forStaff.said("job.gone"));
  return [...jobs.values()].map(({ id }) => id);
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

const readIds = Schema.decodeUnknownOption(Schema.Struct({ ids: failureIds }));

/** The jobs that somebody runs again or dismisses, for the activity log. */
export const jobThing = <Services>(modules: readonly Module<Services>[]): ReadThing<Database> =>
  Effect.fnUntraced(function* (input) {
    const { ids } = Option.getOrElse(readIds(input), () => ({ ids: [] }));
    const jobs = yield* selected(ids);
    return ids.map((id) => {
      const found = jobs.get(id);
      if (!found) return null;
      const { needs, title } = explain(modules, found);
      return { kind: "job", id: found.id, name: title, needs, fields: {} };
    });
  });
