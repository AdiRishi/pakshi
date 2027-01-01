import { type Fields, fieldsIn, isTranslated } from "@repo/definition";
import { localeFor } from "@repo/definition/values";
import { wireDate } from "@repo/definition/wire";
import { decode, describeImage, filesIn, findFiles, textOf, keyOf } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { firstCurrency } from "./currencies.ts";
import { readLinks } from "./links.ts";
import { pathOf, Seo, seoOf, type PublishedIn } from "./pages.ts";
import { readableLinks } from "./references.ts";
import { moderationOf, parseAddresses, slugsInPath, storedIn, type SavedRow } from "./rows.ts";
import type { RecordAccess } from "./scope.ts";
import type { Selected } from "./select.ts";

/** The site checks and receives complete entries. Calls it makes still act for the initiator. */
export const sitePayload = { withPrivate: true, whole: true, forSitePayload: true } as const;

export interface Shown {
  readonly restrict?: RecordAccess | undefined;
  readonly forSitePayload?: boolean;
  readonly withPrivate: boolean;
  /**
   * Whether the reader may open an entry, by its ID. Then only those have their private fields, and
   * each says so in `opened`.
   */
  readonly opens?: ((id: string) => boolean) | undefined;
  /** Whether they get the private link of one that they open. */
  readonly hasLink?: ((id: string) => boolean) | undefined;
  /** Whether a visitor may read an entry themselves. Its private files then have an address that lasts. */
  readonly byRight?: ((id: string) => boolean) | undefined;
  readonly whole: boolean;
  /** Which fields somebody asks for. Without it, all of them. */
  readonly needs?: Selected["needs"] | undefined;
  /** The currencies in which to give a price, as `currenciesFor` finds them. Without it, the first one of the site. */
  readonly currencies?: readonly string[] | undefined;
}

const withoutLinks = (fields: Fields, values: Row): Row =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      fields[name]?.kind === "privateLink" ? null : value,
    ]),
  );

const parseSeo = Schema.decodeUnknownSync(Schema.fromJsonString(Seo));

/**
 * Where a page shows an entry, in its own language. A slug of another language can belong to another
 * entry there, now or later, and the ID of this one never does.
 */
function addressHere(collection: Collection, address: PublishedIn, id: string): PublishedIn {
  const [language, ...slugs] = address;
  const { readIn = language, fields } = collection;
  if (readIn === language) return address;
  const names = slugsInPath(collection);
  const isOwn = (name = "") => {
    const slug = fields.get(name);
    return slug !== undefined && isTranslated(slug.field);
  };
  return [readIn, ...slugs.map((slug, place) => (isOwn(names[place]) ? id : slug))];
}

/** Turns rows into what the site gets, in the same order. */
export const present = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
  shown: Shown,
) {
  const { definition } = collection;
  const { needs = () => true } = shown;
  const { languages, name: siteName } = (yield* Call).release.definition;
  // The site gets one amount of a price, never all of them as staff edit them.
  const currencies = shown.currencies ?? [yield* firstCurrency];
  const all = fieldsOf(definition);
  // Everybody sees the pictures of what staff have approved, as those of content.
  const isPrivate = !isContent(definition) && !collection.latest;
  const withSeo = needs("seo");
  const looked = Object.fromEntries(Object.entries(all).filter(([name]) => withSeo || needs(name)));
  const entries = rows.map((row) => ({
    row,
    stored: storedIn(collection, row),
    seo: parseSeo(row.seo ?? "{}"),
  }));
  const canReference = shown.forSitePayload
    ? undefined
    : yield* readableLinks(
        looked,
        entries.map(({ stored }) => stored),
        shown.restrict,
      );
  const isTheirs = (row: SavedRow) => shown.byRight?.(textOf(row.id)) ?? false;
  const findFor = (byRight: boolean) =>
    findFiles(
      entries.flatMap(({ row, stored, seo }) =>
        isTheirs(row) === byRight
          ? [
              ...filesIn(looked, stored, isPrivate),
              ...(seo.image && withSeo ? [{ id: seo.image[0], private: false }] : []),
            ]
          : [],
      ),
      // A public transcript can need the date of a private recording. Its address never
      // leaves here, so don't sign it for a guest and give their browser a cookie.
      { byRight: byRight || (isContent(definition) && !shown.withPrivate) },
    );
  const [theirs, given] = [yield* findFor(true), yield* findFor(false)];

  const keys = Object.entries(looked).map(([name, field]) => keyOf(name, field));
  const leadsToIn = yield* readLinks(
    entries.map(({ stored }) => Object.fromEntries(keys.map((key) => [key, stored[key] ?? null]))),
  );

  const howItStands = (row: SavedRow) => {
    const { state, isOnline, note } = moderationOf(row);
    return { moderation: { state, isOnline, note } };
  };
  return entries.map(({ row, stored, seo }): Row => {
    const fileOf = isTheirs(row) ? theirs : given;
    const language = textOf(row.language);
    const fields = isPrivate ? all : fieldsIn(all, language);
    const heard = [language, languages[0]];
    const locale = localeFor(language || languages[0], languages);
    const leadsTo = leadsToIn(language);
    const withPrivate = shown.opens?.(textOf(row.id)) ?? shown.withPrivate;
    const decoded = decode(
      fields,
      stored,
      {
        withPrivate,
        whole: shown.whole,
        languages: heard,
        fileOf,
        leadsTo,
        canReference,
        currencies,
        locale,
        needs,
      },
      isPrivate,
    );
    const values =
      withPrivate && shown.hasLink?.(textOf(row.id)) === false
        ? withoutLinks(fields, decoded)
        : decoded;
    const opened = shown.opens && { opened: withPrivate };
    if (!isContent(definition))
      return {
        id: row.id ?? "",
        ...opened,
        version: row.version ?? "",
        createdAt: wireDate(new Date(Number(row.created_at))),
        updatedAt: wireDate(new Date(Number(row.updated_at))),
        ...(definition.owned ? { accountId: row.account_id ?? null } : undefined),
        ...(definition.made === "records" ? { paymentId: row.payment_id ?? null } : undefined),
        ...(collection.approved && howItStands(row)),
        ...values,
      };

    const addresses = parseAddresses(row.languages ?? "[]");
    const published = languages
      .map((one) => addresses.find(([other]) => other === one))
      .filter((found) => found !== undefined);
    const entry = {
      id: row.id ?? "",
      ...opened,
      publishedAt: wireDate(new Date(Number(row.published_at))),
      updatedAt: wireDate(
        new Date(Math.max(Number(row.changed_at ?? 0), Number(row.published_at))),
      ),
      language,
      languages: published.map(([one]) => one),
      ...values,
    };
    if (definition.path === undefined) return entry;
    const address: PublishedIn = addresses.find(([one]) => one === language) ?? [language];
    const here = addressHere(collection, address, textOf(row.id));
    const page = needs("url") && { url: { $path: pathOf(collection, here) } };
    if (!withSeo) return { ...entry, ...page };
    const open = decode(fields, stored, {
      withPrivate: false,
      whole: false,
      languages: heard,
      fileOf,
      leadsTo,
      canReference,
      currencies,
      locale,
    });
    const image = seo.image && fileOf({ id: seo.image[0], private: false });
    const written = {
      ...seo,
      image: image ? describeImage(image, seo.image?.[1] ?? "", heard) : null,
    };
    return {
      ...entry,
      ...page,
      seo:
        definition.made === "single" && here !== address
          ? // Its page has more on it than these words, so it is no copy of the one in another language.
            seoOf(collection, open, written, here, [...published, here], siteName)
          : seoOf(collection, open, written, address, published, siteName),
    };
  });
});
