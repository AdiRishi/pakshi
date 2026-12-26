import { permissionOn, type Verb } from "@repo/definition";
import { filesIn } from "@repo/fields";
import { Files, Shelf } from "@repo/files";
import { Call, Database, mayDo, staffRefusal, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { StaffInput } from "../contract/staff.ts";
import { Draft } from "../publishing/draft.ts";
import { isAsked } from "../publishing/review.ts";
import { valuesIn } from "../publishing/values-in.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readersClock, titleOfValues } from "../titles/title.ts";
import { isForContent } from "./find.ts";

/** The names of all content, with those that this person may use in this way. */
const contentFor = Effect.fnUntraced(function* (verb: Verb) {
  const { staff } = yield* Call;
  const all = [...(yield* (yield* Collections).all).values()].filter(isForContent);
  const names = all.map(({ name }) => name);
  return {
    names,
    theirs: new Set(names.filter((name) => mayDo(staff, permissionOn(name, verb)))),
  };
});

const notTheirs = () => staffRefusal("not_allowed", forStaff.said("media.notYours"));

const check = Effect.fnUntraced(function* (verb: Verb) {
  const content = yield* contentFor(verb);
  return content.theirs.size ? content : yield* notTheirs();
});

const Row = Schema.Struct({
  collection: Schema.String,
  id: Schema.String,
  draft: Schema.fromJsonString(Draft),
  isDeleted: Schema.BooleanFromBit,
  isPlanned: Schema.BooleanFromBit,
  isAsked: Schema.BooleanFromBit,
});

/** What an entry does with a file, from `ownerOf`. The ID of a single can have a "/" in it. */
const readOwner = (owner: string) => {
  const [, id = owner, part = ""] =
    /^(.*)\/(draft|planned|online|version)(?:\/[^/]*)?$/u.exec(owner) ?? [];
  return { id, part };
};

/** The entries that need a file. */
const usesOf = Effect.fnUntraced(function* (file: string, content: readonly string[]) {
  const { sql } = yield* Database;
  const users = yield* (yield* Files).usersOf([file]);
  const isOfContent = ({ owner }: (typeof users)[number]) => content.includes(owner.collection);
  const parts = new Map<string, Set<string>>();
  for (const { owner } of users.filter(isOfContent)) {
    const { id, part } = readOwner(owner.id);
    const key = JSON.stringify([owner.collection, id]);
    parts.set(key, (parts.get(key) ?? new Set()).add(part));
  }
  const needed = [...parts].filter(([, all]) => [...all].some((part) => part !== "version"));
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT e.collection, e.id, e.draft, e.deleted_at IS NOT NULL AS "isDeleted",
        e.publish_at IS NOT NULL AS "isPlanned",
        coalesce(e.${sql.literal(isAsked)}, 0) AS "isAsked"
      FROM json_each(${`[${needed.map(([key]) => key).join()}]`}) w CROSS JOIN pakshi_entries e
      ON e.collection = w.value ->> 0 AND e.id = w.value ->> 1 ORDER BY e.updated_at DESC`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return {
    entries: rows.map((row) => ({
      ...row,
      parts: parts.get(JSON.stringify([row.collection, row.id])) ?? new Set<string>(),
    })),
    isHeld: users.some((user) => !isOfContent(user)),
    isInVersions: users.some(({ owner }) => owner.isWeak),
  };
});
type Use = Effect.Success<ReturnType<typeof usesOf>>["entries"][number];

function stateOf({ isDeleted, isPlanned, parts }: Use) {
  if (isDeleted) return "deleted" as const;
  if (parts.has("online")) return "online" as const;
  return isPlanned && parts.has("planned") ? ("planned" as const) : ("draft" as const);
}

export const listMedia = Effect.fn("media.list")(function* (input: StaffInput<"media.list">) {
  yield* check("read");
  const shelf = yield* Shelf;
  return { ...(yield* shelf.list(input)), size: yield* shelf.size };
});

export const openMedium = Effect.fn("media.open")(function* ({ id }: StaffInput<"media.open">) {
  const { names, theirs } = yield* check("read");
  const { former, ...medium } = yield* (yield* Shelf).find(id);
  const { entries, isHeld, isInVersions } = yield* usesOf(id, names);
  const { languages } = (yield* Call).release.definition;
  const collections = yield* (yield* Collections).forStaff;
  const clock = yield* readersClock;
  const seen = entries.filter(({ collection }) => theirs.has(collection));
  const uses = yield* Effect.forEach(seen, (use) =>
    Effect.gen(function* () {
      const collection = collections.get(use.collection);
      if (!collection) return [];
      const { shared, languages: own } = use.draft;
      const fields = fieldsOf(collection.definition);
      const described = [[null, shared] as const, ...Object.entries(own)].flatMap(
        ([language, values]) =>
          filesIn(fields, values).flatMap(({ id: file, alt = "" }) =>
            file === id && alt.trim() ? [{ language, text: alt.trim() }] : [],
          ),
      );
      const values = valuesIn(collection, use.draft, languages[0], languages[0]);
      const title = yield* titleOfValues(collections, use.collection, values, languages[0], clock);
      return [
        { collection: use.collection, id: use.id, title, state: stateOf(use), alt: described },
      ];
    }),
  );
  return {
    medium,
    former,
    uses: uses.flat(),
    hidden: entries.length - seen.length,
    isHeld,
    isInVersions,
    canReplace:
      !isHeld && (yield* contentFor("edit")).theirs.size > 0 && (yield* mayReplace(entries)),
  };
});

export const addMedia = Effect.fn("media.add")(function* ({ ids }: StaffInput<"media.add">) {
  yield* check("edit");
  const files = yield* Files;
  const users = yield* files.usersOf(ids);
  // A file that somebody sent with a form stays private.
  if (users.length) return yield* staffRefusal("in_use", forStaff.said("media.notNew"));
  yield* files.keep(ids.map((id) => ({ id, alt: {} })));
  return null;
});

export const changeMedium = Effect.fn("media.change")(function* ({
  id,
  ...change
}: StaffInput<"media.change">) {
  yield* check("edit");
  yield* (yield* Shelf).change(id, change);
  return null;
});

/** What visitors see, or soon could without another look, changes only through somebody who publishes. */
const mayReplace = Effect.fnUntraced(function* (entries: readonly Use[]) {
  const { staff } = yield* Call;
  return entries.every((use) => {
    const isSeen = stateOf(use) === "online" || use.parts.has("planned") || use.isAsked;
    return mayDo(staff, permissionOn(use.collection, isSeen ? "publish" : "edit"));
  });
});

const checkEverywhere = Effect.fnUntraced(function* (id: string) {
  const { names } = yield* check("edit");
  const { entries } = yield* usesOf(id, names);
  return (yield* mayReplace(entries))
    ? names
    : yield* staffRefusal("not_allowed", forStaff.said("media.needsPublish"));
});

export const replaceMedium = Effect.fn("media.replace")(function* ({
  id,
  by,
}: StaffInput<"media.replace">) {
  const names = yield* checkEverywhere(id);
  yield* (yield* Shelf).replace(id, by, names);
  return null;
});

export const bringBackMedium = Effect.fn("media.bring_back")(function* ({
  id,
}: StaffInput<"media.bring_back">) {
  const names = yield* checkEverywhere(id);
  yield* (yield* Shelf).bringBack(id, names);
  return null;
});

export const deleteMedia = Effect.fn("media.delete")(function* ({
  ids,
}: StaffInput<"media.delete">) {
  yield* check("edit");
  const shelf = yield* Shelf;
  yield* shelf
    .remove(ids)
    .pipe(
      Effect.catchTag("Refusal", (refusal) =>
        refusal.code === "in_use"
          ? Effect.flatMap(whoNeeds(ids), Effect.fail)
          : Effect.fail(refusal),
      ),
    );
  return null;
});

const mostNamed = 5;
/** Names the pages, so that staff know where to take the file out. */
const whoNeeds = Effect.fnUntraced(function* (ids: readonly string[]) {
  const titles: string[] = [];
  for (const id of ids) {
    if (titles.length >= mostNamed) break;
    const { uses } = yield* openMedium({ id });
    titles.push(...uses.map(({ title }) => title));
  }
  return staffRefusal(
    "in_use",
    titles.length
      ? forStaff.said("media.usedBy", {
          titles: {
            all: [...new Set(titles)]
              .slice(0, mostNamed)
              .map((title) => forStaff.said("quoted", { title })),
          },
        })
      : forStaff.said("media.used"),
  );
});

const readNames = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.optionalKey(Schema.String),
    ids: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

/** A file of the library for the activity log, or several. */
export const mediumThing: ReadThing<Shelf> = Effect.fnUntraced(function* (input) {
  const { id, ids = [] } = Option.getOrUndefined(readNames(input)) ?? {};
  const { languages } = (yield* Call).release.definition;
  const shelf = yield* Shelf;
  return yield* Effect.forEach(id === undefined ? ids : [id], (one) =>
    shelf.find(one).pipe(
      Effect.map(({ name, alt, focus }) => ({
        kind: "medium",
        id: one,
        name,
        fields: {
          name: { label: forStaff.said("log.file"), value: name },
          ...Object.fromEntries(
            languages.map((language) => [
              `alt.${language}`,
              {
                label: forStaff.said("log.alt", { language: { languages: [language] } }),
                value: alt[language] ?? null,
              },
            ]),
          ),
          focus: {
            label: forStaff.said("log.focus"),
            value: `${Math.round(focus.x * 100)} %, ${Math.round(focus.y * 100)} %`,
          },
        },
      })),
      Effect.catchTag("Refusal", () => Effect.succeed(null)),
    ),
  );
});
