import { type Fields, labelOf, permissionOn, type Where } from "@repo/definition";
import {
  Call,
  Database,
  type ExplainJob,
  type Noticed,
  rowsOf,
  type Waiting,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { formsInNeed } from "../forms/settings.ts";
import { PublishProblem } from "../publishing/draft.ts";
import { isAsked, Review } from "../publishing/review.ts";
import { missingIn } from "../reading/singles.ts";
import { keptLonger } from "../retaining.ts";
import { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import { isForContent, isForRecords } from "./find.ts";
import { countForReview, countWaiting } from "./records/count-waiting.ts";

const most = 10;

const readLanguage = rowsOf(Schema.Struct({ language: Schema.String }));
const readArrived = rowsOf(Schema.Struct({ id: Schema.String, at: Schema.Int }));

/** The records that the site says staff have to look at, and those that they have to approve. */
export const findWaiting = Effect.gen(function* () {
  const marked = yield* countWaiting();
  const written = yield* countForReview();
  return [
    ...written.map(({ collection: { name, definition }, ...counted }): Waiting => ({
      ...counted,
      needs: permissionOn(name, "publish"),
      title: labelOf(name, definition),
      detail: forStaff.said("review.toApprove"),
      opens: { place: "collection", collection: name, show: "for_review" },
    })),
    ...marked.map(({ collection: { name, definition }, ...counted }): Waiting => {
      const reason = optionIn(definition.fields, definition.todo ?? {});
      return {
        ...counted,
        needs: permissionOn(name, "edit"),
        title: labelOf(name, definition),
        ...(reason !== undefined && { detail: reason }),
        opens: { place: "collection", collection: name, isWaiting: true },
      };
    }),
  ];
});

/** The option that everything there has, such as "Needs a yes", if the site looks at nothing else. */
function optionIn(fields: Fields, where: Where) {
  const [[name, value] = ["", null], ...others] = Object.entries(where);
  const isOption = fields[name]?.kind === "select" && Predicate.isString(value);
  return isOption && !others.length ? value : undefined;
}

/** The singles that pages can't read yet, because nobody has published what they need. */
const needed = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).all;
  const singles = [...collections.values()].filter(
    (collection) =>
      isForContent(collection) &&
      collection.definition.made === "single" &&
      missingIn(collection, [], languages[0]),
  );
  const all = yield* Effect.forEach(
    singles,
    Effect.fnUntraced(function* (collection) {
      const { name, table, definition } = collection;
      const rows = yield* readLanguage(sql`SELECT language FROM ${sql(table)} WHERE id = ${name}`);
      const published = rows.map(({ language }) => language);
      const missing = languages.filter((language) => missingIn(collection, published, language));
      if (!missing.length) return [];
      const one: Noticed = {
        needs: permissionOn(name, "publish"),
        section: "waiting",
        title: labelOf(name, definition),
        detail: published.length
          ? forStaff.said("needed.more", { languages: { languages: missing } })
          : forStaff.said("needed.first"),
        count: null,
        at: null,
        by: null,
        opens: { place: "entry", collection: name, id: name },
      };
      return [one];
    }),
  );
  return all.flat();
});

/** What visitors sent last, with the name of the form. */
const arrived = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).forStaff;
  const forms = [...collections.values()].filter(
    (collection) => isForRecords(collection) && collection.definition.made === "form",
  );
  const found = yield* Effect.forEach(forms, ({ name, table, definition }) =>
    Effect.map(
      readArrived(sql`SELECT id, created_at AS at FROM ${sql(table)}
        WHERE deleted_at IS NULL AND held_until IS NULL ORDER BY created_at DESC LIMIT ${most}`),
      (rows) => rows.map((row) => ({ name, definition, ...row })),
    ),
  );
  const newest = found.flat();
  const references = newest.map(({ name, id }) => ({ to: name, id }));
  const titles = yield* titlesOf(collections, references, languages[0]);
  return newest.map(({ name, definition, id, at }): Noticed => {
    const label = labelOf(name, definition);
    return {
      needs: permissionOn(name, "read"),
      section: "lately",
      title: titles.find((one) => one.collection === name && one.id === id)?.title || label,
      detail: label,
      count: null,
      at,
      by: null,
      opens: { place: "entry", collection: name, id },
    };
  });
});

const Changed = Schema.Struct({
  collection: Schema.String,
  id: Schema.String,
  publish_at: Schema.NullOr(Schema.Int),
  publish_languages: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.String))),
  publish_problem: Schema.NullOr(PublishProblem),
  stopped_at: Schema.NullOr(Schema.Int),
  offline_at: Schema.NullOr(Schema.Int),
  offline_by: Schema.NullOr(Schema.String),
  planned_by: Schema.NullOr(Schema.String),
  review: Schema.NullOr(Schema.fromJsonString(Review)),
  updated_at: Schema.Int,
  updated_by: Schema.NullOr(Schema.String),
});
type Changed = typeof Changed.Type;
const readChanged = rowsOf(Changed);

/** What waits for a review, what goes live next, what couldn't, and what colleagues worked on. */
const entries = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const collections = yield* (yield* Collections).forStaff;
  const known = JSON.stringify(
    [...collections.values()].filter(isForContent).map(({ name }) => name),
  );
  const columns = sql.literal(
    "collection, id, publish_at, publish_languages, publish_problem, stopped_at, planned_by, offline_at, offline_by, review, updated_at, updated_by",
  );
  // The plus keeps SQLite from reading a whole collection. It then follows the index of the order.
  const theirs = sql`deleted_at IS NULL AND +collection IN (SELECT value FROM json_each(${known}))`;
  const read = (rest: Statement<object>) =>
    readChanged(sql`SELECT ${columns} FROM pakshi_entries WHERE ${theirs} AND ${rest}`);
  // What came back is for whoever asked.
  const reviews = yield* read(sql`review IS NOT NULL
    AND (${sql.literal(isAsked)} OR review ->> 'to' = ${staff?.id ?? null})
    ORDER BY updated_at DESC LIMIT ${most}`);
  const stopped = yield* read(
    sql`publish_problem IS NOT NULL ORDER BY stopped_at DESC LIMIT ${most}`,
  );
  const planned = yield* read(sql`publish_at IS NOT NULL ORDER BY publish_at LIMIT ${most}`);
  const ending = yield* read(
    sql`offline_at IS NOT NULL AND live <> '{}' ORDER BY offline_at LIMIT ${most}`,
  );
  const changed = yield* read(sql`1 ORDER BY updated_at DESC LIMIT ${most}`);

  const references = [...reviews, ...stopped, ...planned, ...ending, ...changed].map(
    ({ collection, id }) => ({
      to: collection,
      id,
    }),
  );
  const titles = yield* titlesOf(collections, references, languages[0]);
  const about = ({ collection, id }: Changed) => {
    const definition = collections.get(collection)?.definition;
    const label = labelOf(collection, definition ?? {});
    const found = titles.find((one) => one.collection === collection && one.id === id)?.title;
    return {
      needs: permissionOn(collection, "read"),
      // The only entry of a single is better known by the name of its page.
      title: (definition?.made === "single" ? undefined : found) || label,
      count: null,
      opens: { place: "entry", collection, id },
    } as const;
  };
  return [
    ...reviews.flatMap((entry): Noticed[] => {
      const { review } = entry;
      if (!review) return [];
      const { kind, at, by } = review;
      const isAsking = kind === "asked";
      if (isAsking && by.id === staff?.id)
        return [
          {
            ...about(entry),
            needs: permissionOn(entry.collection, "edit"),
            section: "asked",
            detail: forStaff.said("review.waits"),
            at,
            by: null,
          },
        ];
      return [
        {
          ...about(entry),
          needs: permissionOn(entry.collection, isAsking ? "publish" : "edit"),
          section: "waiting",
          detail: isAsking
            ? forStaff.said("review.asked", { name: by.name })
            : forStaff.said("review.sentBack", { name: by.name, note: review.note }),
          at,
          by: by.name,
        },
      ];
    }),
    ...stopped.map((entry): Noticed => ({
      ...about(entry),
      needs: permissionOn(entry.collection, "publish"),
      section: "problem",
      kind: "data.stopped",
      detail: forStaff.said("publish.stopped", { why: entry.publish_problem ?? "" }),
      at: entry.stopped_at,
      by: null,
    })),
    ...planned.map((entry): Noticed => ({
      ...about(entry),
      section: "next",
      ...(languages.length > 1 && {
        detail: forStaff.said("publish.languages", {
          languages: { languages: entry.publish_languages ?? [] },
        }),
      }),
      at: entry.publish_at,
      by: entry.planned_by,
    })),
    ...ending.map((entry): Noticed => ({
      ...about(entry),
      section: "next",
      detail: forStaff.said("publish.goesOffline"),
      at: entry.offline_at,
      by: entry.offline_by,
    })),
    ...changed.map((entry): Noticed => ({
      ...about(entry),
      section: "lately",
      at: entry.updated_at,
      by: entry.updated_by,
    })),
  ];
});

/** The collections that still have records which they promised to forget by now. */
const overdue = Effect.gen(function* () {
  const collections = yield* (yield* Collections).forStaff;
  return (yield* keptLonger).flatMap(({ collection, count, why }): Noticed[] => {
    const found = collections.get(collection);
    if (!found) return [];
    return [
      {
        needs: permissionOn(collection, "edit"),
        section: "problem",
        title: labelOf(collection, found.definition),
        detail: forStaff.said("keptLonger", { count, why }),
        count: null,
        at: null,
        by: null,
        opens: { place: "collection", collection, show: "all" },
      },
    ];
  });
});

const settings = Effect.map(formsInNeed, (all) =>
  all.map(({ form: { name, definition }, says }): Noticed => ({
    needs: "settings.edit",
    section: "waiting",
    title: labelOf(name, definition),
    detail: forStaff.said(says),
    count: null,
    at: null,
    by: null,
    opens: { place: "form_settings", collection: name },
  })),
);

export const dataAttention = Effect.map(
  Effect.all([needed, arrived, entries, overdue, settings], { concurrency: 4 }),
  (all) => all.flat(),
);

const readPlace = Schema.decodeUnknownOption(Schema.Struct({ collection: Schema.String }));

export const explainDataJob: ExplainJob = (name, payload) => {
  const { collection } = Option.getOrElse(readPlace(payload), () => ({ collection: "" }));
  return name === "data.notify" || name === "data.reply"
    ? {
        needs: permissionOn(collection, "read"),
        title: forStaff.said(name === "data.notify" ? "job.notify" : "job.reply"),
        advice: forStaff.said("job.notifyAdvice"),
      }
    : name === "data.publish"
      ? {
          needs: permissionOn(collection, "publish"),
          title: forStaff.said("job.publish"),
        }
      : {
          needs: "settings.edit",
          title: forStaff.said("job.tidy"),
        };
};
