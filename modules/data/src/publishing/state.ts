import { write } from "@repo/definition/texts";
import { Call, Database, staffReader, staffRefusal, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import type { EntryState } from "../contract/staff/content.ts";
import { pathOf } from "../reading/pages.ts";
import { readSaved, slugsInPath, type SavedRow } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findContent, PublishProblem, type EntryName } from "./draft.ts";
import { Review } from "./review.ts";
import { LastStep } from "./step.ts";

const Languages = Schema.fromJsonString(Schema.Array(Schema.String));
const readRow = Schema.decodeUnknownSync(
  Schema.Struct({
    revision: Schema.String,
    changed: Languages,
    rewritten: Languages,
    lacking: Languages,
    publish_at: Schema.NullOr(Schema.Int),
    publish_languages: Schema.NullOr(Languages),
    publish_problem: Schema.NullOr(PublishProblem),
    planned_by: Schema.NullOr(Schema.String),
    plan_is_old: Schema.BooleanFromBit,
    offline_at: Schema.NullOr(Schema.Int),
    offline_by: Schema.NullOr(Schema.String),
    published_at: Schema.NullOr(Schema.Int),
    last_step: Schema.NullOr(Schema.fromJsonString(LastStep)),
    review: Schema.NullOr(Schema.fromJsonString(Review)),
    updated_at: Schema.Int,
    updated_by: Schema.NullOr(Schema.String),
    /** The languages in which it is published, each with the slugs of its page. */
    live: Schema.fromJsonString(
      Schema.Array(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.String])),
    ),
  }),
);

/** What `stateIn` needs. `alias` is a row of `pakshi_entries`. */
export function stateColumns(collection: Collection, alias: string) {
  const slugs = slugsInPath(collection).map((name) => `, ${valueOf(collection, name, "l")}`);
  const own = [
    "revision",
    "changed",
    "rewritten",
    "lacking",
    "publish_at",
    "publish_languages",
    "publish_problem",
    "planned_by",
    "plan_is_old",
    "offline_at",
    "offline_by",
    "last_step",
    "review",
  ];
  return `${[...own, "updated_at", "updated_by"].map((column) => `${alias}.${column}`).join(", ")},
    (SELECT min(l.published_at) FROM ${identifier(collection.table)} l WHERE l.id = ${alias}.id)
      AS published_at,
    (SELECT json_group_array(json_array(l.language${slugs.join("")}))
      FROM ${identifier(collection.table)} l WHERE l.id = ${alias}.id) AS live`;
}

/** Turns a row with those columns into what staff see. */
export const stateIn = Effect.fnUntraced(function* (collection: Collection, row: SavedRow) {
  const { address } = yield* Site;
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const { live, changed, rewritten, lacking, publish_at, publish_languages, ...rest } =
    readRow(row);
  const published = languages.flatMap((language) => {
    const found = live.find(([one]) => one === language);
    if (!found) return [];
    const page =
      collection.definition.path === undefined
        ? null
        : new URL(pathOf(collection, found), address).href;
    return [{ language, page }];
  });
  const state: typeof EntryState.Type = {
    revision: rest.revision,
    published,
    changed: published.flatMap(({ language }) => (changed.includes(language) ? [language] : [])),
    rewritten: published.flatMap(({ language }) =>
      rewritten.includes(language) ? [language] : [],
    ),
    lacking: published.flatMap(({ language }) => (lacking.includes(language) ? [language] : [])),
    scheduled:
      publish_at === null
        ? null
        : {
            at: publish_at,
            languages: publish_languages ?? languages,
            by: rest.planned_by,
            isOld: rest.plan_is_old,
          },
    offline: rest.offline_at === null ? null : { at: rest.offline_at, by: rest.offline_by },
    publishedAt: rest.published_at,
    review:
      rest.review?.kind === "asked"
        ? {
            ...rest.review,
            by: rest.review.by.name,
            isYours: rest.review.by.id === staff?.id,
          }
        : rest.review && { ...rest.review, by: rest.review.by.name },
    lastStep: rest.last_step && {
      ...rest.last_step,
      by: rest.last_step.by?.name ?? null,
      isYours: staff !== null && rest.last_step.by?.id === staff.id,
    },
    problem: rest.publish_problem && write(rest.publish_problem, yield* staffReader),
    updatedAt: rest.updated_at,
    updatedBy: rest.updated_by,
  };
  return state;
});

/** Where one entry stands now, or `undefined` if nobody has saved it. */
export const readState = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { sql } = yield* Database;
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${stateColumns(collection, "n")} FROM pakshi_entries n
      WHERE n.collection = ${literal(collection.name)} AND n.id = ? AND n.deleted_at IS NULL`,
      [id],
    ),
  );
  return row && (yield* stateIn(collection, row));
});

/** The answer to a call that has just changed an entry. */
export const stateAfter = Effect.fnUntraced(function* ({ collection: name, id }: EntryName) {
  const state = yield* readState(yield* findContent(name), id);
  // A colleague can have deleted it in the same second.
  return state ?? (yield* staffRefusal("not_found", forStaff.said("deleted.justNow")));
});
