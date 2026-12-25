import { labelOf, type Fields, type Where } from "@repo/definition";
import {
  Call,
  Database,
  type ExplainJob,
  type Noticed,
  type TextLanguage,
  type Words,
} from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { PublishProblem } from "../publishing/draft.ts";
import { Collections } from "../schema/collections.ts";
import { titlesOf } from "../titles/title.ts";
import { isForContent } from "./find.ts";
import { countWaiting } from "./records/count-waiting.ts";

const most = 10;

/** What visitors sent, and the records that the site says staff have to look at. */
const waiting = Effect.map(countWaiting(), (all) =>
  all.map(({ collection: { name, definition }, count, newest }): Noticed => {
    const where = definition.waiting;
    const reason = where && optionIn(definition.fields, where);
    return {
      area: "records",
      section: "waiting",
      title: labelOf(name, definition),
      ...(reason !== undefined && { detail: { en: reason, fr: reason } }),
      count,
      at: newest,
      by: null,
      opens: {
        place: "collection",
        collection: name,
        ...(where ? { show: "all", where } : { show: "new" }),
      },
    };
  }),
);

/** The option that everything there has, such as "Needs a yes", if the site looks at nothing else. */
function optionIn(fields: Fields, where: Where) {
  const [[name, value] = ["", null], ...others] = Object.entries(where);
  const isOption = fields[name]?.kind === "select" && Predicate.isString(value);
  return isOption && !others.length ? value : undefined;
}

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
      detail: whyStopped(entry),
      at: entry.updated_at,
      by: null,
    })),
    ...planned.map((entry): Noticed => ({
      ...about(entry),
      section: "next",
      ...(languages.length > 1 && { detail: whereTo(languagesIn(entry)) }),
      at: entry.publish_at,
      by: entry.updated_by,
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

const readProblem = Schema.decodeUnknownOption(PublishProblem);
function whyStopped({ publish_problem }: Changed): Words {
  const why = Option.getOrElse(readProblem(publish_problem), () => ({ en: "", fr: "" }));
  return {
    en: `This couldn't go online. ${why.en}`,
    fr: `La mise en ligne n'a pas marché. ${why.fr}`,
  };
}

function whereTo(languages: readonly string[]): Words {
  const named = (speech: TextLanguage) => {
    const names = new Intl.DisplayNames([speech], { type: "language" });
    return new Intl.ListFormat(speech).format(languages.map((one) => names.of(one) ?? one));
  };
  return { en: `In ${named("en")}.`, fr: `En ${named("fr")}.` };
}

export const dataAttention = Effect.map(Effect.all([waiting, entries], { concurrency: 2 }), (all) =>
  all.flat(),
);

export const explainDataJob: ExplainJob = (name) =>
  name === "data.notify"
    ? {
        area: "records",
        title: {
          en: "Nobody got an email about something that a visitor sent",
          fr: "Personne n'a reçu d'e-mail pour ce qu'un visiteur a envoyé",
        },
        advice: {
          en: "You find it with the new ones.",
          fr: "Vous le trouvez avec les nouveaux.",
        },
      }
    : name === "data.publish"
      ? {
          area: "content",
          title: {
            en: "Something that was planned didn't go online",
            fr: "Quelque chose de prévu n'a pas été mis en ligne",
          },
        }
      : {
          area: "settings",
          title: {
            en: "The nightly clean-up failed",
            fr: "Le nettoyage de la nuit n'a pas marché",
          },
        };
