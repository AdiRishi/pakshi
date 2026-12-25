import { labelOf } from "@repo/definition";
import { Call, Database, type ExplainJob, type Noticed } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { titlesOf } from "../titles/title.ts";
import { isForContent } from "./find.ts";
import { countNew } from "./records/count-new.ts";

const most = 10;

/** Forms that have something new in them. */
const newInForms = Effect.gen(function* () {
  const { collections } = (yield* Call).release.definition;
  return (yield* countNew()).map(({ collection, count, newest }): Noticed => ({
    area: "records",
    section: "waiting",
    title: labelOf(collection, collections[collection] ?? {}),
    detail: "",
    count,
    at: newest,
    by: null,
    opens: { place: "collection", collection, show: "new" },
  }));
});

interface Changed {
  readonly collection: string;
  readonly id: string;
  readonly publish_at: number | null;
  readonly publish_languages: string | null;
  readonly publish_problem: string | null;
  readonly updated_at: number;
  readonly updated_by: string | null;
}

/** What goes live next, what couldn't, and what colleagues worked on. */
const entries = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).all;
  const known = JSON.stringify(
    [...collections.values()].filter(isForContent).map(({ name }) => name),
  );
  const columns = sql.literal(
    "collection, id, publish_at, publish_languages, publish_problem, updated_at, updated_by",
  );
  // The plus keeps SQLite from reading a whole collection. It then follows the index of the order.
  const theirs = sql`deleted_at IS NULL AND +collection IN (SELECT value FROM json_each(${known}))`;
  const [stopped, planned, changed] = yield* batch([
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE publish_problem IS NOT NULL AND ${theirs} ORDER BY updated_at DESC LIMIT ${most}`,
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE publish_at IS NOT NULL AND ${theirs} ORDER BY publish_at LIMIT ${most}`,
    sql<Changed>`SELECT ${columns} FROM pakshi_entries
      WHERE ${theirs} ORDER BY updated_at DESC LIMIT ${most}`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));

  const references = [...stopped, ...planned, ...changed].map(({ collection, id }) => ({
    to: collection,
    id,
  }));
  const titles = yield* titlesOf(collections, references, languages[0]);
  const about = ({ collection, id }: Changed) => {
    const definition = collections.get(collection)?.definition;
    const label = labelOf(collection, definition ?? {});
    const found = titles.find((one) => one.collection === collection && one.id === id)?.title;
    return {
      area: "content",
      // The only entry of a single is better known by the name of its page.
      title: (definition?.made === "single" ? undefined : found) || label,
      count: null,
      opens: { place: "entry", collection, id },
    } as const;
  };
  return [
    ...stopped.map((entry): Noticed => ({
      ...about(entry),
      section: "problem",
      detail: `It didn't go live. ${entry.publish_problem ?? ""}`,
      at: entry.updated_at,
      by: null,
    })),
    ...planned.map((entry): Noticed => ({
      ...about(entry),
      section: "next",
      detail: languages.length > 1 ? `In ${languagesIn(entry).join(", ")}.` : "",
      at: entry.publish_at,
      by: entry.updated_by,
    })),
    ...changed.map((entry): Noticed => ({
      ...about(entry),
      section: "lately",
      detail: "",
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

export const dataAttention = Effect.map(
  Effect.all([newInForms, entries], { concurrency: 2 }),
  (all) => all.flat(),
);

export const explainDataJob: ExplainJob = (name) =>
  name === "data.notify"
    ? {
        area: "records",
        title: "Nobody got an email about something that a visitor sent",
        advice: "You find it with the new ones.",
      }
    : name === "data.publish"
      ? { area: "content", title: "Something that was planned didn't go live" }
      : { area: "settings", title: "The nightly clean-up failed" };
