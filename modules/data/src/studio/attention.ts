import { type Fields, labelOf, permissionOn, type Where } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import { Call, Database, type ExplainJob, type Noticed, type Waiting } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { PublishProblem } from "../publishing/draft.ts";
import { isAsked, Review } from "../publishing/review.ts";
import { missingIn } from "../reading/singles.ts";
import { keptLonger } from "../retaining.ts";
import { Collections } from "../schema/collections.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import { isForContent, isForRecords } from "./find.ts";
import { countWaiting } from "./records/count-waiting.ts";

const most = 10;

/** The records that the site says staff have to look at. */
export const findWaiting = Effect.map(countWaiting(), (all) =>
  all.map(({ collection: { name, definition }, ...counted }): Waiting => {
    const reason = optionIn(definition.fields, definition.todo ?? {});
    return {
      ...counted,
      needs: permissionOn(name, "edit"),
      title: labelOf(name, definition),
      ...(reason !== undefined && { detail: reason }),
      opens: { place: "collection", collection: name, isWaiting: true },
    };
  }),
);

/** The option that everything there has, such as "Needs a yes", if the site looks at nothing else. */
function optionIn(fields: Fields, where: Where) {
  const [[name, value] = ["", null], ...others] = Object.entries(where);
  const isOption = fields[name]?.kind === "select" && Predicate.isString(value);
  return isOption && !others.length ? value : undefined;
}

/** The singles that pages can't read yet, because nobody has published what they need. */
const needed = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).all;
  const singles = [...collections.values()].filter(
    (collection) =>
      isForContent(collection) &&
      collection.definition.made === "single" &&
      missingIn(collection, [], languages[0]),
  );
  if (!singles.length) return [];
  const found = yield* batch(
    singles.map(({ name, table }) =>
      sql.unsafe<{ language: string }>(`SELECT language FROM ${identifier(table)} WHERE id = ?`, [
        name,
      ]),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return singles.flatMap((collection, index): Noticed[] => {
    const { name, definition } = collection;
    const published = (found[index] ?? []).map(({ language }) => language);
    const missing = languages.filter((language) => missingIn(collection, published, language));
    if (!missing.length) return [];
    return [
      {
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
      },
    ];
  });
});

/** What visitors sent last, with the name of the form. */
const arrived = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).forStaff;
  const forms = [...collections.values()].filter(
    (collection) => isForRecords(collection) && collection.definition.made === "form",
  );
  if (!forms.length) return [];
  const found = yield* batch(
    forms.map(({ table }) =>
      sql.unsafe<{ id: string; created_at: number }>(
        `SELECT id, created_at FROM ${identifier(table)}
          WHERE deleted_at IS NULL AND held_until IS NULL ORDER BY created_at DESC LIMIT ${most}`,
      ),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  const newest = forms.flatMap(({ name, definition }, index) =>
    (found[index] ?? []).map(({ id, created_at: at }) => ({ name, definition, id, at })),
  );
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

interface Changed {
  readonly collection: string;
  readonly id: string;
  readonly publish_at: number | null;
  readonly publish_languages: string | null;
  readonly publish_problem: string | null;
  readonly planned_by: string | null;
  readonly review: string | null;
  readonly updated_at: number;
  readonly updated_by: string | null;
}

/** What waits for a review, what goes live next, what couldn't, and what colleagues worked on. */
const entries = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const collections = yield* (yield* Collections).forStaff;
  const known = JSON.stringify(
    [...collections.values()].filter(isForContent).map(({ name }) => name),
  );
  const columns = sql.literal(
    "collection, id, publish_at, publish_languages, publish_problem, planned_by, review, updated_at, updated_by",
  );
  // The plus keeps SQLite from reading a whole collection. It then follows the index of the order.
  const theirs = sql`deleted_at IS NULL AND +collection IN (SELECT value FROM json_each(${known}))`;
  const [reviews, stopped, planned, changed] = yield* batch([
    // What came back is for whoever asked.
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE review IS NOT NULL AND ${theirs}
        AND (${sql.literal(isAsked)} OR review ->> 'to' = ${staff?.id ?? null})
      ORDER BY updated_at DESC LIMIT ${most}`,
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE publish_problem IS NOT NULL AND ${theirs} ORDER BY updated_at DESC LIMIT ${most}`,
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE publish_at IS NOT NULL AND ${theirs} ORDER BY publish_at LIMIT ${most}`,
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE ${theirs} ORDER BY updated_at DESC LIMIT ${most}`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));

  const references = [...reviews, ...stopped, ...planned, ...changed].map(({ collection, id }) => ({
    to: collection,
    id,
  }));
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
      const review = Option.getOrUndefined(readReview(entry.review));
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
      detail: whyStopped(entry),
      at: entry.updated_at,
      by: null,
    })),
    ...planned.map((entry): Noticed => ({
      ...about(entry),
      section: "next",
      ...(languages.length > 1 && {
        detail: forStaff.said("publish.languages", {
          languages: { languages: languagesIn(entry) },
        }),
      }),
      at: entry.publish_at,
      by: entry.planned_by,
    })),
    ...changed.map((entry): Noticed => ({
      ...about(entry),
      section: "lately",
      at: entry.updated_at,
      by: entry.updated_by,
    })),
  ];
});

const readLanguages = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const languagesIn = ({ publish_languages }: Changed) =>
  Option.getOrElse(readLanguages(publish_languages), () => []);

const readReview = Schema.decodeUnknownOption(Schema.fromJsonString(Review));
const readProblem = Schema.decodeUnknownOption(PublishProblem);
const whyStopped = ({ publish_problem }: Changed) =>
  forStaff.said("publish.stopped", {
    why: Option.getOrElse(readProblem(publish_problem), (): Said => ""),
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

export const dataAttention = Effect.map(
  Effect.all([needed, arrived, entries, overdue], { concurrency: 4 }),
  (all) => all.flat(),
);

const readPlace = Schema.decodeUnknownOption(Schema.Struct({ collection: Schema.String }));

export const explainDataJob: ExplainJob = (name, payload) => {
  const { collection } = Option.getOrElse(readPlace(payload), () => ({ collection: "" }));
  return name === "data.notify"
    ? {
        needs: permissionOn(collection, "read"),
        title: forStaff.said("job.notify"),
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
