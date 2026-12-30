import type { SiteDefinition } from "@repo/definition";
import {
  Database,
  hash,
  letOthersIn,
  Refusal,
  releaseIdentity,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { pointsInto } from "../titles/references.ts";
import type { SiteCollections } from "./collections.ts";
import { isContent } from "./layout.ts";
import { Cursor, pagesOf, pageSize, type ShapeCheck } from "./shape-checks.ts";

const cursor = Schema.NullOr(Schema.fromJsonString(Cursor));
const readProgress = rowsOf(Schema.Struct({ step: Schema.Int, cursor }));
const readPending = rowsOf(Schema.Struct({ step: Schema.Int, id: Schema.String, cursor }));

export const stopChecking = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM pakshi_shape_changes`;
  yield* sql`DELETE FROM pakshi_shape_watches`;
  yield* sql`DELETE FROM pakshi_shape_check`;
});

function watchesFor(checks: readonly ShapeCheck[], collections: SiteCollections) {
  const watches: [string, number][] = [];
  for (const [step, { collection, resumesModeration }] of checks.entries()) {
    watches.push([collection.table, step]);
    if (resumesModeration) watches.push([`moderated:${collection.name}`, step]);
  }
  // Nested references have no reverse index. Losing a target invalidates the scan of their roots.
  for (const target of collections.values()) {
    const from = checks.filter(({ fields }) => pointsInto(fields, target.name));
    if (
      from.some(
        ({ collection }) => !isContent(collection.definition) || !isContent(target.definition),
      )
    )
      watches.push([target.table, -1]);
    if (
      isContent(target.definition) &&
      from.some(
        ({ collection, resumesModeration }) =>
          isContent(collection.definition) || resumesModeration,
      )
    )
      watches.push([`entry:${target.name}`, -1]);
  }
  return watches;
}

type Live = Effect.Success<ReturnType<typeof releaseIdentity>>;

export const beginChecking = Effect.fnUntraced(function* (
  live: Live,
  next: SiteDefinition,
  checks: readonly ShapeCheck[],
  collections: SiteCollections,
  tables: ReadonlySet<string>,
) {
  const { sql } = yield* Database;
  const scope = checks.map(({ collection, languages }) => [
    collection.table,
    languages,
    [...collection.fields.values()].map(({ key, place }) => [key, place]),
  ]);
  const signature = yield* hash(JSON.stringify([live, next.collections, next.languages, scope]));
  const token = crypto.randomUUID();
  const [saved] = yield* readProgress(sql`UPDATE pakshi_shape_check SET token = ${token}
    WHERE signature = ${signature} RETURNING step, cursor`);
  if (!saved) {
    yield* stopChecking;
    yield* sql`INSERT INTO pakshi_shape_check (one, token, signature, step) VALUES (1, ${token}, ${signature}, 0)`;
    const watches = watchesFor(checks, collections);
    yield* sql`INSERT INTO pakshi_shape_watches (source, step)
      SELECT value ->> 0, value ->> 1 FROM json_each(${JSON.stringify(watches)})`;
  }
  return { live, token, saved, pages: checks.map((check) => pagesOf(check, collections, tables)) };
});

type Progress = Effect.Success<ReturnType<typeof beginChecking>>;

const confirm = Effect.fnUntraced(function* ({ live, token }: Progress, activated = false) {
  const { sql } = yield* Database;
  const current = yield* sql`SELECT 1 FROM pakshi_shape_check WHERE token = ${token}`;
  if (!current.length || (!activated && !Equal.equals(live, yield* releaseIdentity("live"))))
    return yield* new Refusal({
      code: "invalid",
      message: "The site changed during its release checks. Try this release again.",
    });
});

const refuse = (problems: readonly string[]) =>
  problems.length
    ? Effect.fail(new Refusal({ code: "invalid", message: problems.join("\n") }))
    : Effect.void;

/** Keep the cursor before the first failure while counting the rest of that table. */
export const scan = Effect.fnUntraced(function* (progress: Progress) {
  const { sql } = yield* Database;
  const { pages, saved } = progress;
  let after = saved?.cursor ?? undefined;
  const problems: string[] = [];
  for (const [step, page] of pages.entries()) {
    if (step < (saved?.step ?? 0)) continue;
    const advance = transaction(
      Effect.gen(function* () {
        yield* confirm(progress);
        const next = yield* page.checkPage(after);
        if (!problems.length && !page.problems().length)
          yield* sql`UPDATE pakshi_shape_check SET step = ${next ? step : step + 1},
          cursor = ${next ? JSON.stringify(next) : null}`;
        return next;
      }),
    );
    do {
      after = yield* advance;
      if (after || step + 1 < pages.length) yield* letOthersIn;
    } while (after);
    problems.push(...page.problems());
  }
  yield* refuse(problems);
});

/** A changed translation can carry shared values. Reread the entry in pages by language. */
const checkChanges = Effect.fnUntraced(function* (progress: Progress, activated = false) {
  const { sql } = yield* Database;
  const [first] = yield* readPending(
    sql`SELECT step, id, cursor FROM pakshi_shape_changes ORDER BY step, id LIMIT 1`,
  );
  if (!first) return true;
  const { step, id } = first;
  const page = progress.pages[step];
  if (!page) return yield* Effect.die(new Error("Missing release check"));
  const ids = page.content
    ? [id]
    : (yield* readPending(
        sql`SELECT step, id, cursor FROM pakshi_shape_changes WHERE step = ${step} ORDER BY id LIMIT ${pageSize}`,
      )).map((row) => row.id);
  const next = yield* page.checkPage(first.cursor ?? undefined, ids, activated);
  yield* refuse(page.problems());
  if (next && page.content)
    yield* sql`UPDATE pakshi_shape_changes SET cursor = ${JSON.stringify(next)} WHERE step = ${step} AND id = ${id}`;
  else {
    const last = next?.id ?? ids.at(-1);
    yield* sql`DELETE FROM pakshi_shape_changes WHERE step = ${step} AND id <= ${last}`;
  }
  return false;
});

export const checkActivationChanges = Effect.fnUntraced(function* (progress: Progress) {
  yield* confirm(progress, true);
  while (!(yield* checkChanges(progress, true)));
});

export const finishChecking = Effect.fnUntraced(function* <A, E, R>(
  progress: Progress,
  finish: Effect.Effect<A, E, R>,
) {
  const attempt = transaction(
    Effect.gen(function* () {
      yield* confirm(progress);
      if (yield* checkChanges(progress)) return { value: yield* finish };
    }),
  );
  for (;;) {
    const done = yield* attempt;
    if (done) return done.value;
    yield* letOthersIn;
  }
});
