import { isOfShop, labelOf, permissionOn, type Verb } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import { filesIn, misfit } from "@repo/fields";
import { type Accepts, Files } from "@repo/files";
import { files, type Sight } from "@repo/files/contract";
import {
  ask,
  Call,
  Database,
  mayDo,
  type Modules,
  staffRefusal,
  transaction,
  type ReadThing,
  rowsOf,
  tell,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { published } from "../contract/published.ts";
import type { StaffInput } from "../contract/staff.ts";
import { Draft } from "../publishing/draft.ts";
import { placesOf } from "../publishing/files.ts";
import { readAllOnline } from "../publishing/online.ts";
import { isAsked } from "../publishing/review.ts";
import { stepOf } from "../publishing/step.ts";
import { partsOf, valuesIn } from "../publishing/values-in.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, type ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readersClock, titlesOfValues } from "../titles/title.ts";
import { contentFor } from "./content-rights.ts";

/** A file that only pages have which this person may not read isn't there for them. */
const readSight = Effect.gen(function* () {
  const { staff } = yield* Call;
  const names = [...(yield* Collections.all).keys()];
  const reads = (name: string) => mayDo(staff, permissionOn(name, "read"));
  return {
    theirs: names.filter(reads),
    others: names.filter((name) => !reads(name)),
  } satisfies Sight;
});

const notTheirs = () => staffRefusal("not_allowed", forStaff.said("media.notYours"));

const check = Effect.fnUntraced(function* (verb: Verb) {
  const content = yield* contentFor(verb);
  return content.theirs.length ? content.names : yield* notTheirs();
});

const DraftText = Schema.fromJsonString(Draft);
const readRows = rowsOf(
  Schema.Struct({
    collection: Schema.String,
    id: Schema.String,
    draft: DraftText,
    planned: Schema.NullOr(DraftText),
    /** The languages in which visitors see it. */
    live: Schema.fromJsonString(Schema.Array(Schema.String)),
    isDeleted: Schema.BooleanFromBit,
    isPlanned: Schema.BooleanFromBit,
    isAsked: Schema.BooleanFromBit,
  }),
);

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
  const rows = yield* readRows(sql`SELECT e.collection, e.id, e.draft, e.planned,
        (SELECT json_group_array(key) FROM json_each(e.live)) AS live,
        e.deleted_at IS NOT NULL AS "isDeleted",
        e.plan IS NOT NULL AS "isPlanned",
        coalesce(e.${sql.literal(isAsked)}, 0) AS "isAsked"
      FROM json_each(${`[${needed.map(([key]) => key).join()}]`}) w CROSS JOIN pakshi_entries e
      ON e.collection = w.value ->> 0 AND e.id = w.value ->> 1 ORDER BY e.updated_at DESC`);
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

function stateOf({ isDeleted, isPlanned, parts }: Use): (typeof states)[number] {
  if (isDeleted) return "deleted";
  if (parts.has("online")) return "online";
  return isPlanned && parts.has("planned") ? "planned" : "draft";
}

const states = ["online", "planned", "draft", "deleted"] as const;

/** Current library files visible to this member of staff. */
export const readMedia = Effect.fnUntraced(
  function* (ids: readonly string[]) {
    yield* check("read");
    return yield* ask(files, "lookup", { ids, sight: yield* readSight });
  },
  Effect.catchTag("Refusal", () => Effect.succeed([])),
  Effect.orDie,
);

export const listMedia = Effect.fn("media.list")(function* (input: StaffInput<"media.list">) {
  yield* check("read");
  return yield* ask(files, "list", { ...input, sight: yield* readSight });
});

/** The places that have a file, in the drafts, the plans and on the website, for each entry. */
const placesIn = Effect.fnUntraced(function* (uses: readonly Use[], file: string) {
  const collections = yield* Collections.all;
  const isOnline = (use: Use) => use.parts.has("online");
  const online = yield* readAllOnline(
    uses.filter(isOnline).map((use) => ({ ...use, languages: use.live })),
  );
  const onlineOf = new Map(uses.filter(isOnline).map((use, at) => [use, online[at]]));
  return uses.flatMap((use) => {
    const collection = collections.get(use.collection);
    if (!collection) return [];
    const drafts = [
      use.parts.has("draft") ? use.draft : undefined,
      use.parts.has("planned") ? use.planned : undefined,
      onlineOf.get(use),
    ];
    return drafts
      .flatMap((draft) => (draft ? placesOf(collection, draft) : []))
      .filter(({ id }) => id === file)
      .map(({ accepts }) => ({ use, accepts }));
  });
});

/** What pages are called, in their order, for somebody who may read them. */
const namesOf = Effect.fnUntraced(function* (uses: readonly Use[]) {
  const { staff, release } = yield* Call;
  const [first] = release.definition.languages;
  const collections = yield* Collections.forStaff;
  const seen = uses.map((use) => {
    const collection = collections.get(use.collection);
    return collection && mayDo(staff, permissionOn(use.collection, "read"))
      ? { collection, values: valuesIn(collection, use.draft, first, release.definition.languages) }
      : undefined;
  });
  const titles = yield* titlesOfValues(
    collections,
    seen.map((one) => one && { name: one.collection.name, values: one.values }),
    first,
    yield* readersClock,
  );
  return seen.map(
    (one, at) => one && (titles[at] || labelOf(one.collection.name, one.collection.definition)),
  );
});
/** The same inside a sentence. */
const sayPages = (uses: readonly Use[]) =>
  Effect.map(namesOf(uses), (names) =>
    names.map((title) =>
      title === undefined ? forStaff.said("media.hiddenPage") : forStaff.said("quoted", { title }),
    ),
  );

/** How the pictures of a draft are described on the page itself, by language if that matters. */
function descriptionsIn(collection: ShownCollection, draft: Draft, file: string) {
  const fields = fieldsOf(collection.definition);
  return partsOf(draft).flatMap(([language, values]) =>
    filesIn(fields, values).flatMap(({ id, alt }) =>
      id === file && alt !== undefined ? [{ language: language || null, text: alt.trim() }] : [],
    ),
  );
}

export const openMedium = Effect.fn("media.open")(function* ({ id }: StaffInput<"media.open">) {
  const content = yield* check("read");
  const { medium, former } = yield* ask(files, "open", { id, sight: yield* readSight });
  const { entries, isHeld, isInVersions } = yield* usesOf(id, content);
  const collections = yield* Collections.forStaff;
  const names = yield* namesOf(entries);
  const uses = entries.flatMap((use, at) => {
    const title = names[at];
    const collection = collections.get(use.collection);
    if (title === undefined || !collection) return [];
    const described = descriptionsIn(collection, use.draft, id);
    return [
      {
        collection: use.collection,
        id: use.id,
        title,
        state: stateOf(use),
        alt: described.filter(({ text }) => text),
        follows: described.some(({ text }) => !text),
      },
    ];
  });
  const places = yield* placesIn(entries, id);
  return {
    medium,
    former,
    uses: uses.toSorted((one, other) => states.indexOf(one.state) - states.indexOf(other.state)),
    hidden: entries.length - uses.length,
    isHeld,
    isInVersions,
    canChange: (yield* contentFor("edit")).theirs.length > 0 && (yield* mayChange(entries)),
    accepts: allOf(places.map(({ accepts }) => accepts)),
  };
});

/** What fits all of them. */
function allOf(places: readonly Accepts[]) {
  const types = places.flatMap((one) => (one.types ? [one.types] : []));
  const sizes = places.flatMap(({ maxMb }) => maxMb ?? []);
  return {
    image: places.some(({ image }) => image),
    types: types.length
      ? (types[0] ?? []).filter((one) => types.every((all) => all.includes(one)))
      : null,
    maxMb: sizes.length ? Math.min(...sizes) : null,
  };
}

export const addMedia = Effect.fn("media.add")(function* ({ ids }: StaffInput<"media.add">) {
  yield* check("edit");
  yield* transaction(putIn(ids));
  return null;
});
const putIn = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { usersOf, keep, hiddenFromStaff } = yield* Files;
  // A file that somebody sent with a form stays private.
  if ((yield* usersOf(ids)).length || (yield* hiddenFromStaff(ids)).size)
    return yield* staffRefusal("in_use", forStaff.said("media.notNew"));
  yield* keep(ids.map((id) => ({ id, alt: {} })));
});

/** What visitors see, or soon could without another look, changes only through somebody who publishes. */
const mayChange = Effect.fnUntraced(function* (entries: readonly Use[]) {
  const { staff } = yield* Call;
  return entries.every((use) => {
    const isSeen = stateOf(use) === "online" || use.parts.has("planned") || use.isAsked;
    return mayDo(staff, permissionOn(use.collection, isSeen ? "publish" : "edit"));
  });
});

/** Finds a file for whoever may change it wherever it is used. */
const findToChange = Effect.fnUntraced(function* (id: string) {
  const names = yield* check("edit");
  const { medium, former } = yield* ask(files, "open", { id, sight: yield* readSight });
  const { entries, isHeld } = yield* usesOf(id, names);
  if (!(yield* mayChange(entries)))
    return yield* staffRefusal("not_allowed", forStaff.said("media.needsPublish"));
  return { medium, former, entries, isHeld };
});
/** The same for another file in its place. */
const findToReplace = Effect.fnUntraced(function* (id: string) {
  const { isHeld, ...found } = yield* findToChange(id);
  if (isHeld) return yield* staffRefusal("in_use", forStaff.said("media.held"));
  return found;
});

/** Gives pages another revision, so that whoever has one open looks at it before they publish it. */
const tellPages = Effect.fnUntraced(function* (
  did: "replace" | "change",
  { width }: { readonly width: number },
  entries: readonly Use[],
) {
  const { sql } = yield* Database;
  const pages = JSON.stringify(entries.map((use) => [use.collection, use.id]));
  const step = yield* stepOf(`${did}_${width > 0 ? "picture" : "file"}`);
  yield* sql`UPDATE pakshi_entries SET revision = ${crypto.randomUUID()}, last_step = ${step}
    WHERE (collection, id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${pages}))`;
  // The search finds a film by its subtitles, and those go with the film.
  if (did === "replace" && width === 0)
    yield* tell(published, "changed", {
      entries: entries.map(({ collection, id }) => ({ collection, id })),
    });
});

/** Refuses a file that one of the pages couldn't have, and names the first of them. */
const checkFits = Effect.fnUntraced(function* (
  id: string,
  next: Parameters<typeof misfit>[0],
  entries: readonly Use[],
) {
  for (const { use, accepts } of yield* placesIn(entries, id)) {
    const why = misfit(next, accepts);
    if (!why) continue;
    const [page = forStaff.said("media.hiddenPage")] = yield* sayPages([use]);
    const says = {
      picture: () => forStaff.said("media.needsPicture", { page }),
      type: () => forStaff.said("media.needsType", { page, types: { oneOf: accepts.types ?? [] } }),
      size: () => forStaff.said("media.tooLarge", { page, size: accepts.maxMb ?? 0 }),
    }[why];
    return yield* staffRefusal("invalid", says());
  }
});

const change = Effect.fnUntraced(function* (input: StaffInput<"media.change">) {
  const { medium, entries } = yield* findToChange(input.id);
  yield* ask(files, "change", input);
  yield* tellPages("change", medium, entries);
  return null;
});
const replace = Effect.fnUntraced(function* (input: StaffInput<"media.replace">) {
  const { id, by } = input;
  const { medium, entries } = yield* findToReplace(id);
  const next = (yield* (yield* Files).describe([by], { private: false })).get(by);
  if (next) yield* checkFits(id, next, entries);
  yield* ask(files, "replace", input);
  yield* tellPages("replace", medium, entries);
  return null;
});
const bringBack = Effect.fnUntraced(function* (input: StaffInput<"media.bring_back">) {
  const { medium, former, entries } = yield* findToReplace(input.id);
  const next = former.find((one) => one.id === input.former);
  if (next) yield* checkFits(input.id, next, entries);
  yield* ask(files, "bring_back", input);
  yield* tellPages("replace", medium, entries);
  return null;
});
// One of the pages could go online between the look and the change, and that takes who may publish.
export const changeMedium = (input: StaffInput<"media.change">) => transaction(change(input));
export const replaceMedium = (input: StaffInput<"media.replace">) => transaction(replace(input));
export const bringBackMedium = (input: StaffInput<"media.bring_back">) =>
  transaction(bringBack(input));

export const deleteMedia = Effect.fn("media.delete")(function* ({
  ids,
}: StaffInput<"media.delete">) {
  const names = yield* check("edit");
  yield* ask(files, "delete", { ids, sight: yield* readSight }).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      refusal.code === "in_use"
        ? Effect.flatMap(whoNeeds(ids, names), Effect.fail)
        : Effect.fail(refusal),
    ),
  );
  return null;
});

const mostNamed = 5;
/** Names the pages, so that staff know where to take the file out. */
const whoNeeds = Effect.fnUntraced(function* (ids: readonly string[], names: readonly string[]) {
  const pages = new Map<string, Said>();
  for (const id of ids) {
    if (pages.size >= mostNamed) break;
    const { entries } = yield* usesOf(id, names);
    for (const page of yield* sayPages(entries.slice(0, mostNamed)))
      pages.set(JSON.stringify(page), page);
  }
  return staffRefusal(
    "in_use",
    pages.size
      ? forStaff.said("media.usedBy", { titles: { all: [...pages.values()].slice(0, mostNamed) } })
      : forStaff.said("media.used"),
  );
});

const readNames = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.optionalKey(Schema.String),
    ids: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

/** The operation has asked already whether this person sees the file. */
const everywhere: Sight = { theirs: [], others: [] };

/** A file of the library for the activity log, or several. */
export const mediumThing: ReadThing<Files | Modules | Database> = Effect.fnUntraced(
  function* (input) {
    const { id, ids = [] } = Option.getOrUndefined(readNames(input)) ?? {};
    const { languages } = (yield* Call).release.definition;
    const all = id === undefined ? ids : [id];
    const users = yield* (yield* Files).usersOf(all);
    return yield* Effect.forEach(all, (one) => {
      const places = users.filter(({ file }) => file === one).map(({ owner }) => owner.collection);
      // Whoever sees the website doesn't always see the products, which can have it for themselves.
      const [first = ""] = places;
      const needs =
        places.length > 0 && places.every(isOfShop) ? permissionOn(first, "read") : "website.read";
      return ask(files, "open", { id: one, sight: everywhere }).pipe(
        Effect.map(({ medium: { name, alt, focus } }) => ({
          kind: "medium",
          id: one,
          name,
          needs,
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
      );
    });
  },
);
