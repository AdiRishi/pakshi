import { wireDate, type Json } from "@repo/definition";
import { Files } from "@repo/files";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { decode, filesIn, type FileUse, type FoundFile } from "../values/decode.ts";
import { pathOf, Seo, seoOf, type PublishedIn } from "./pages.ts";
import { storedIn, type SavedRow } from "./rows.ts";

export interface Shown {
  readonly withPrivate: boolean;
  readonly whole: boolean;
}

const parseSeo = Schema.decodeUnknownSync(Schema.fromJsonString(Seo));
const parseLanguages = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.String])),
  ),
);

/** Looks up the files that some values name. Those of records are always private. */
export const findFiles = Effect.fnUntraced(function* (uses: readonly FileUse[]) {
  const files = yield* Files;
  const find = (isPrivate: boolean) => {
    const ids = uses.filter((use) => use.private === isPrivate).map(({ id }) => id);
    return ids.length
      ? files.describe([...new Set(ids)], { private: isPrivate })
      : Effect.succeed<ReadonlyMap<string, FoundFile>>(new Map());
  };
  const [open, hidden] = yield* Effect.all([find(false), find(true)], { concurrency: 2 });
  return ({ id, private: isPrivate }: FileUse) => (isPrivate ? hidden : open).get(id);
});

/** Turns rows into what the site gets, in the same order. */
export const present = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
  shown: Shown,
) {
  const { definition } = collection;
  const { languages } = (yield* Call).release.definition;
  const fields = fieldsOf(definition);
  const isPrivate = !isContent(definition);
  const entries = rows.map((row) => ({
    row,
    stored: storedIn(collection, row),
    seo: parseSeo(row.seo ?? "{}"),
  }));
  const fileOf = yield* findFiles(
    entries.flatMap(({ stored, seo }) => [
      ...filesIn(fields, stored, isPrivate),
      ...(seo.image ? [{ id: seo.image[0], private: false }] : []),
    ]),
  );

  return entries.map(({ row, stored, seo }): Row => {
    const values = decode(fields, stored, { ...shown, fileOf }, isPrivate);
    if (!isContent(definition))
      return {
        id: row.id ?? "",
        version: row.version ?? "",
        createdAt: wireDate(new Date(Number(row.created_at))),
        updatedAt: wireDate(new Date(Number(row.updated_at))),
        ...(definition.owned ? { accountId: row.account_id ?? null } : undefined),
        ...(definition.made === "records" ? { paymentId: row.payment_id ?? null } : undefined),
        ...values,
      };

    const all = parseLanguages(row.languages ?? "[]");
    const published = languages
      .map((one) => all.find(([language]) => language === one))
      .filter((found) => found !== undefined);
    const entry = {
      id: row.id ?? "",
      publishedAt: wireDate(new Date(Number(row.published_at))),
      languages: published.map(([language]) => language),
      ...values,
    };
    if (definition.path === undefined) return entry;
    const address: PublishedIn = all.find(([language]) => language === row.language) ?? [""];
    const open = decode(fields, stored, { withPrivate: false, whole: false, fileOf });
    const image = seo.image && fileOf({ id: seo.image[0], private: false });
    const written = {
      ...seo,
      image: image ? describeImage(image, seo.image?.[1] ?? "") : null,
    };
    return {
      ...entry,
      url: { $path: pathOf(collection, address) },
      seo: seoOf(collection, open, written, address, published),
    };
  });
});

export const describeImage = ({ id, url, width, height }: FoundFile, alt: string): Json => ({
  $image: { id, url, alt, width, height },
});
