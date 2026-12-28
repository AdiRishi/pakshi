import { productsCollection } from "@repo/definition";
import { isEmailAddress } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import type { Output, StaffCall } from "@repo/staff-client";

import { entryIdOf } from "./entry-id.ts";
import { type ImportedPrice, splitPrices } from "./product-prices.ts";
import { languagesOf, type Mistake, type NamedEntry } from "./read-folder.ts";
import {
  convertFields,
  type Conversion,
  type FileField,
  type NamedReference,
  readTime,
} from "./values.ts";

/** What the site says about the collection that everything goes into. */
export type Target = Output<StaffCall, "import.open"> & {
  readonly collection: string;
  /** When the command began. */
  readonly now: number;
};

export interface InOneLanguage {
  readonly language: string;
  readonly values: { readonly [name: string]: Json };
  readonly seo: { readonly title: string | null; readonly description: string | null };
  readonly oldPaths: readonly string[];
}

/** What a file of the folder becomes. */
export interface Converted {
  /** What the command calls it in its answer. */
  readonly name: string;
  /** Where it is, for messages. */
  readonly file: string;
  /** As the Runtime takes it. */
  readonly entry: {
    readonly id: string;
    readonly account?: string | null;
    readonly prices?: readonly ImportedPrice[];
    readonly languages: readonly InOneLanguage[];
  };
  readonly publishedAt: number | null;
  readonly references: readonly NamedReference[];
  readonly files: readonly { readonly file: string; readonly field: FileField }[];
  readonly mistakes: readonly (Mistake & { readonly field: string })[];
}

/** A path or a whole address, but not of the old home page, because the site has one of its own. */
const isOldAddress = (text: string) =>
  /^(?:\/|https?:\/\/)/u.test(text) &&
  URL.canParse(text, "https://site") &&
  new URL(text, "https://site").pathname !== "/";

export function convertEntry(
  {
    key,
    products = {},
    collection,
    made,
    owner,
    fields,
    hasPages,
    languages,
    timeZone,
    now,
  }: Target,
  { name, file, shownAs = typeof name === "string" ? name : file, entry, account }: NamedEntry,
  idOf: Conversion["idOf"],
): Converted {
  const mistakes: (Mistake & { readonly field: string })[] = [];
  const references: NamedReference[] = [];
  const files: { readonly file: string; readonly field: FileField }[] = [];
  const reportIn = (language: string) => (path: string, mistake: string) => {
    const text = `${path} ${mistake}`;
    mistakes.push({
      file,
      field: path.split(".")[0] ?? "",
      text: language in (entry.translations ?? {}) ? `In ${language}: ${text}` : text,
    });
  };
  const own = reportIn("");

  const inEach = languagesOf(entry, languages[0]).map((written): InOneLanguage => {
    const { language, oldAddresses = [], seo = {} } = written;
    const report = reportIn(language);
    if (!languages.includes(language))
      own("language", `can't be "${language}". The site has ${languages.join(", ")}.`);
    if (oldAddresses.length && !hasPages)
      report("oldAddresses", `lead nowhere, because ${collection} has no path in src/site.ts.`);
    for (const address of oldAddresses)
      if (!isOldAddress(address))
        report("oldAddresses", `can't have "${address}". Write one such as "/2019/05/storm.html".`);
    return {
      language,
      values: convertFields(fields, written.fields, {
        key,
        products: new Map(Object.entries(products)),
        timeZone,
        namesPeople: made === "records",
        report,
        refer: (reference) => references.push(reference),
        idOf(named, field, why) {
          files.push({ file: named, field });
          return idOf(named, field, why);
        },
      }),
      seo: { title: seo.title ?? null, description: seo.description ?? null },
      oldPaths: oldAddresses.filter(isOldAddress),
    };
  });

  const { languages: inLanguages, prices } =
    collection === productsCollection && typeof name === "string"
      ? splitPrices(inEach, (variant) => entryIdOf(key, `${collection}/${name}`, variant))
      : { languages: inEach, prices: undefined };

  if (account === null ? owner === "required" : account !== undefined && !isEmailAddress(account))
    own("account", "needs the email address of whom this belongs to.");

  const written = entry.publishedAt;
  const publishedAt = written === undefined ? null : (readTime(written, timeZone) ?? NaN);
  if (Number.isNaN(publishedAt)) own("publishedAt", 'needs a time, such as "2019-05-04T09:30".');
  if (publishedAt !== null && publishedAt > now)
    own("publishedAt", "is in the future. Leave it out, and plan the entry in Studio.");
  return {
    name: shownAs,
    file,
    // The only entry of a single is called like the single.
    entry: {
      id: made === "single" ? collection : entryIdOf(key, collection, name),
      ...(account !== undefined && { account }),
      ...(prices && { prices }),
      languages: inLanguages,
    },
    publishedAt,
    references,
    files,
    mistakes,
  };
}
