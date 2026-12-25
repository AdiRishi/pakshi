import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Call } from "../calls/call.ts";
import { Database } from "../database/database.ts";
import { Jobs } from "../jobs/jobs.ts";
import type { Module } from "../module.ts";
import { staffRefusal } from "../refusal.ts";
import { Words } from "../words.ts";
import type { FailedWork, Noticed } from "./attention.ts";

const job = { name: Schema.String, payload: Schema.fromJsonString(Schema.Json) };
const Failed = Schema.Struct({ ...job, id: Schema.String });
/** One job, or all that failed for one reason. The payload is that of the last one. */
const Listed = Schema.Struct({
  ...job,
  ids: Schema.fromJsonString(Schema.NonEmptyArray(Schema.String)),
  can_run_again: Schema.BooleanFromBit,
  status: Schema.Literals(["retrying", "failed"]),
  words: Schema.NullOr(Schema.fromJsonString(Words)),
  failed_at: Schema.Int,
});

/** For a job that only whoever built the site can make sense of. */
const unknown: FailedWork = {
  area: "settings",
  title: {
    en: "Something that Pakshi does by itself failed",
    fr: "Quelque chose que Pakshi fait tout seul n'a pas marché",
  },
  advice: {
    en: "If it stays here, tell whoever looks after the site.",
    fr: "Si cela reste ici, prévenez la personne qui s'occupe du site.",
  },
};

const over: Words = {
  en: "Pakshi has stopped trying.",
  fr: "Pakshi a arrêté d'essayer.",
};
const goesOn: Words = {
  en: "Pakshi is still trying.",
  fr: "Pakshi essaie encore.",
};
const together = (one: Words, other: Words): Words => ({
  en: `${one.en} ${other.en}`,
  fr: `${one.fr} ${other.fr}`,
});

const explain = <Services>(
  modules: readonly Module<Services>[],
  { name, payload }: Pick<typeof Failed.Type, "name" | "payload">,
) => modules.find(({ jobs }) => jobs?.requests.has(name))?.explainJob?.(name, payload) ?? unknown;

/** The jobs that failed in the last 30 days and haven't succeeded since. */
export const failedJobs = <Services>(modules: readonly Module<Services>[]) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const many = new Map(modules.flatMap(({ explainMany = {} }) => Object.entries(explainMany)));
    const names = JSON.stringify([...many.keys()]);
    const read = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Listed,
      // Beside `max`, SQLite takes the other columns from the row that has it.
      execute:
        () => sql`SELECT name, payload, can_run_again, status, words, max(failed_at) AS failed_at,
          json_group_array(id) AS ids FROM pakshi_jobs_failed
        GROUP BY CASE WHEN name IN (SELECT value FROM json_each(${names}))
          THEN name || can_run_again || status || error || coalesce(words, '') ELSE id END
        ORDER BY max(failed_at) DESC LIMIT 20`,
    });
    const rows = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
    return rows.map(
      ({ ids, can_run_again: canRunAgain, status, words, failed_at, ...job }): Noticed => {
        const { area, title, advice } = explain(modules, job);
        const isOver = status === "failed";
        const next = isOver ? over : goesOn;
        const why = words ?? advice;
        return {
          area,
          section: "problem",
          title: ids.length > 1 ? (many.get(job.name)?.(ids.length) ?? title) : title,
          detail: why === undefined ? next : together(next, why),
          count: null,
          at: failed_at,
          by: null,
          opens: null,
          ...(isOver ? { failedJobs: { ids, canRunAgain } } : undefined),
        };
      },
    );
  });

/**
 * Those of these jobs that Pakshi has given up and that whoever asks can see. A colleague may have
 * tried some of them again already. It refuses if none is left.
 */
const givenUp = <Services>(
  modules: readonly Module<Services>[],
  ids: readonly string[],
  toRun: boolean,
) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const { staff } = yield* Call;
    const read = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Failed,
      execute: () => sql`SELECT id, name, payload FROM pakshi_jobs_failed
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) AND status = 'failed'
          AND ${toRun ? sql`can_run_again = 1` : sql`1`}`,
    });
    const jobs = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
    const theirs = jobs.filter((job) => staff?.areas.includes(explain(modules, job).area));
    if (theirs.length) return theirs.map(({ id }) => id);
    return yield* staffRefusal("not_found", {
      en: "This isn't there any more. Somebody else may have tried it again.",
      fr: "Ce n'est plus là. Quelqu'un d'autre l'a peut-être relancé.",
    });
  });

export const runAgain = <Services>(modules: readonly Module<Services>[], ids: readonly string[]) =>
  Effect.gen(function* () {
    const jobs = yield* Jobs;
    yield* jobs.runAgain(yield* givenUp(modules, ids, true));
  });

export const dismiss = <Services>(modules: readonly Module<Services>[], ids: readonly string[]) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const these = JSON.stringify(yield* givenUp(modules, ids, false));
    yield* sql`DELETE FROM pakshi_jobs_failed
      WHERE id IN (SELECT value FROM json_each(${these}))`;
  });
