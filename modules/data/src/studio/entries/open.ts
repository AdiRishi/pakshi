import type { Json } from "@repo/definition/wire";
import { decode, describeImage, filesIn, findFiles } from "@repo/fields";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { allowedActions, fittingColumn } from "../../actions/actions.ts";
import { withoutHidden } from "../../conditions/hidden.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { readTree } from "../../publishing/below.ts";
import {
  chosenLanguages,
  emptyDraft,
  findEntry,
  findRevision,
  type Draft,
  type EntryName,
} from "../../publishing/draft.ts";
import { listAddresses } from "../../publishing/free-address.ts";
import { readOnline } from "../../publishing/online.ts";
import { readState } from "../../publishing/state.ts";
import { valuesIn } from "../../publishing/values-in.ts";
import { findVersion } from "../../publishing/versions.ts";
import { seoFrom } from "../../reading/pages.ts";
import { visibleLinks } from "../../reading/references.ts";
import { Collections } from "../../schema/collections.ts";
import { fieldsOf, type Collection } from "../../schema/layout.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { namedBy } from "../../titles/references.ts";
import { titlesAndNames } from "../../titles/title.ts";
import { findForContent } from "../find.ts";

const everything = { withPrivate: true, whole: true };
const forVisitors = { withPrivate: false, whole: false };

/** An entry as it is on somebody's desk, in all languages. */
export const openEntry = Effect.fn("content.open")(function* ({ collection: name, id }: EntryName) {
  const { seen: collection } = yield* findForContent(name);
  const { definition } = collection;
  const state = (yield* readState(collection, id)) ?? null;
  // Nobody has to make the only entry of a single first.
  const isNew = state === null && definition.made === "single" && id === collection.name;
  const { draft } = isNew ? { draft: emptyDraft } : yield* findEntry({ collection: name, id });

  return {
    state,
    ...(yield* describeDraft(collection, draft)),
    addresses: yield* listAddresses(collection, id),
    tree: yield* readTree(collection, id),
  };
});

export const openOnline = Effect.fn("content.online")(function* (
  input: StaffInput<"content.online">,
) {
  const { seen, whole } = yield* findForContent(input.collection);
  const { live } = yield* findRevision(input);
  const { languages } = (yield* Call).release.definition;
  const published = languages.filter((language) => language in live);
  const draft = yield* readOnline(input, published);
  const { languages: translations, titles } = yield* describeDraft(seen, draft, published);
  const actions = new Map(
    (yield* fittingActions(whole, input.id)).map(({ language, fitting }) => [language, fitting]),
  );
  return {
    languages: translations.map((row) => ({ ...row, actions: actions.get(row.language) ?? [] })),
    titles,
  };
});

export const openPlanned = Effect.fn("content.planned")(function* (
  input: StaffInput<"content.planned">,
) {
  const { seen } = yield* findForContent(input.collection);
  const { plan, planned } = yield* findRevision(input);
  if (!plan || !planned)
    return yield* staffRefusal("condition", forStaff.said("publish.noPlan"), {
      collection: input.collection,
    });
  const { chosen } = yield* chosenLanguages(seen, plan.languages);
  return yield* describeDraft(seen, planned, chosen);
});

/** An earlier version as a draft, to lay beside the one of today. */
export const openVersion = Effect.fn("content.open_version")(function* ({
  number,
  ...entry
}: StaffInput<"content.open_version">) {
  const { seen: collection } = yield* findForContent(entry.collection);
  return yield* describeDraft(collection, yield* findVersion({ ...entry, number }));
});

/** What a draft says in each language of the site, with the titles of what it points at. */
export const describeDraft = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  languages?: readonly string[],
) {
  const { languages: known } = (yield* Call).release.definition;
  const fields = fieldsOf(collection.definition);
  const inEach = (languages ?? known).map((language) => ({
    language,
    stored: valuesIn(collection, draft, language, known),
    written: draft.seo[language] ?? {},
  }));
  const fileOf = yield* findFiles(
    inEach.flatMap(({ stored, written }) => [
      ...filesIn(fields, stored),
      ...(written.image ? [{ id: written.image[0], private: false }] : []),
    ]),
  );
  const pictures = inEach.flatMap(({ stored, written }) => [
    ...filesIn(fields, stored)
      .filter((use) => use.accepts.image && !use.private)
      .map(({ id }) => id),
    ...(written.image ? [written.image[0]] : []),
  ]);
  const pictureOf = (image: readonly [string, string] | undefined): Json => {
    const file = image && fileOf({ id: image[0], private: false });
    return image && file ? describeImage(file, image[1]) : null;
  };

  const references = inEach.flatMap(({ stored }) => namedBy(fields, stored));
  const collections = yield* Collections.forStaff;
  const titles = yield* titlesAndNames(collections, references, known[0]);
  const canReference = visibleLinks(collections, titles);
  return {
    languages: inEach.map(({ language, stored, written }) => {
      const shown = decode(fields, withoutHidden(collection, stored, language), {
        ...forVisitors,
        canReference,
        languages: [language, known[0]],
        fileOf,
      });
      const own = seoFrom(collection, shown);
      return {
        language,
        values: decode(fields, stored, { ...everything, fileOf, canReference }),
        seo: {
          title: written.title ?? null,
          description: written.description ?? null,
          image: pictureOf(written.image),
        },
        seoFromEntry: {
          title: own.title || null,
          description: own.description || null,
          image: own.image,
        },
      };
    }),
    described: Object.fromEntries(
      pictures.flatMap((id) => {
        const file = fileOf({ id, private: false });
        return file ? [[id, file.alt]] : [];
      }),
    ),
    titles,
  };
});

const readFitting = rowsOf(
  Schema.Struct({
    language: Schema.String,
    fitting: Schema.fromJsonString(Schema.Array(Schema.String)),
  }),
);

/** An action gets what visitors see, so one that nobody published has none. */
const fittingActions = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { sql } = yield* Database;
  const { staff, release } = yield* Call;
  const { handlers } = release.definition;
  const actions = allowedActions(collection, handlers, staff);
  if (!actions.length) return [];
  return yield* readFitting(sql`
    SELECT e.language, ${sql.literal(fittingColumn(collection, actions, "e"))} AS fitting
    FROM ${sql(collection.table)} e WHERE e.id = ${id}`);
});
