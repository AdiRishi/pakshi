import { fieldsIn } from "@repo/definition";
import { wireDate } from "@repo/definition/wire";
import { decode, describeImage, filesIn, findFiles, textOf } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { pathOf, Seo, seoOf, type PublishedIn } from "./pages.ts";
import { parseAddresses, storedIn, type SavedRow } from "./rows.ts";

export interface Shown {
  readonly withPrivate: boolean;
  readonly whole: boolean;
}

const parseSeo = Schema.decodeUnknownSync(Schema.fromJsonString(Seo));

/** Turns rows into what the site gets, in the same order. */
export const present = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
  shown: Shown,
) {
  const { definition } = collection;
  const { languages, name: siteName } = (yield* Call).release.definition;
  const all = fieldsOf(definition);
  const isPrivate = !isContent(definition);
  const entries = rows.map((row) => ({
    row,
    stored: storedIn(collection, row),
    seo: parseSeo(row.seo ?? "{}"),
  }));
  const fileOf = yield* findFiles(
    entries.flatMap(({ stored, seo }) => [
      ...filesIn(all, stored, isPrivate),
      ...(seo.image ? [{ id: seo.image[0], private: false }] : []),
    ]),
  );

  return entries.map(({ row, stored, seo }): Row => {
    const language = textOf(row.language);
    const fields = isPrivate ? all : fieldsIn(all, language);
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

    const addresses = parseAddresses(row.languages ?? "[]");
    const published = languages
      .map((one) => addresses.find(([other]) => other === one))
      .filter((found) => found !== undefined);
    const entry = {
      id: row.id ?? "",
      publishedAt: wireDate(new Date(Number(row.published_at))),
      languages: published.map(([one]) => one),
      ...values,
    };
    if (definition.path === undefined) return entry;
    const address: PublishedIn = addresses.find(([one]) => one === language) ?? [language];
    const open = decode(fields, stored, { withPrivate: false, whole: false, fileOf });
    const image = seo.image && fileOf({ id: seo.image[0], private: false });
    const written = {
      ...seo,
      image: image ? describeImage(image, seo.image?.[1] ?? "") : null,
    };
    return {
      ...entry,
      url: { $path: pathOf(collection, address) },
      seo: seoOf(collection, open, written, address, published, siteName),
    };
  });
});
