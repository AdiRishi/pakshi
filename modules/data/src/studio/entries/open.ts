import type { Json } from "@repo/definition";
import { Call, Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { fittingColumn, fittingIn } from "../../actions/actions.ts";
import { withoutHidden } from "../../conditions/hidden.ts";
import { emptyDraft, findEntry, type EntryName } from "../../publishing/draft.ts";
import { listAddresses } from "../../publishing/free-address.ts";
import { readState } from "../../publishing/state.ts";
import { valuesIn } from "../../publishing/values-in.ts";
import { seoFrom } from "../../reading/pages.ts";
import { describeImage, findFiles } from "../../reading/present.ts";
import { Collections } from "../../schema/collections.ts";
import { fieldsOf, type Collection } from "../../schema/layout.ts";
import { identifier } from "../../schema/text.ts";
import { referencesIn } from "../../titles/references.ts";
import { titlesOf } from "../../titles/title.ts";
import { decode, filesIn } from "../../values/decode.ts";
import { findForContent } from "../find.ts";

const everything = { withPrivate: true, whole: true };
const forVisitors = { withPrivate: false, whole: false };

/** An entry as it is on somebody's desk, in all languages. */
export const openEntry = Effect.fn("content.open")(function* ({ collection: name, id }: EntryName) {
  const collection = yield* findForContent(name);
  const { definition } = collection;
  const { languages: known } = (yield* Call).release.definition;
  const state = (yield* readState(collection, id)) ?? null;
  // Nobody has to make the only entry of a single first.
  const isNew = state === null && definition.made === "single" && id === collection.name;
  const { draft } = isNew ? { draft: emptyDraft } : yield* findEntry({ collection: name, id });

  const fields = fieldsOf(definition);
  const inEach = known.map((language) => ({
    language,
    stored: valuesIn(collection, draft, language, known[0]),
    written: draft.seo[language] ?? {},
  }));
  const fileOf = yield* findFiles(
    inEach.flatMap(({ stored, written }) => [
      ...filesIn(fields, stored),
      ...(written.image ? [{ id: written.image[0], private: false }] : []),
    ]),
  );
  const pictureOf = (image: readonly [string, string] | undefined): Json => {
    const file = image && fileOf({ id: image[0], private: false });
    return image && file ? describeImage(file, image[1]) : null;
  };

  const references = inEach.flatMap(({ stored }) => referencesIn(fields, stored));
  return {
    state,
    languages: inEach.map(({ language, stored, written }) => {
      const shown = decode(fields, withoutHidden(collection, stored), { ...forVisitors, fileOf });
      const own = seoFrom(collection, shown);
      return {
        language,
        values: decode(fields, stored, { ...everything, fileOf }),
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
    addresses: yield* listAddresses({ collection: name, id }),
    actions: yield* fittingActions(collection, id),
    titles: yield* titlesOf(yield* (yield* Collections).all, references, known[0]),
  };
});

/** An action gets what visitors see, so one that nobody published has none. */
const fittingActions = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { sql } = yield* Database;
  const { handlers, languages } = (yield* Call).release.definition;
  const [row] = yield* sql.unsafe<{ fitting: string }>(
    `SELECT ${fittingColumn(collection, handlers, "e")} AS fitting
      FROM ${identifier(collection.table)} e WHERE e.id = ? ORDER BY e.language = ? DESC LIMIT 1`,
    [id, languages[0]],
  );
  return fittingIn(row?.fitting);
});
