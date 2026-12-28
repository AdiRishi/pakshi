import { draftsWithItem, openDraft, publish, saveDraft, undone } from "@repo/data";
import { drafts, published, type Row } from "@repo/data/contract";
import { categoriesCollection, productsCollection } from "@repo/definition";
import { write } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import { textOf } from "@repo/fields";
import { Files } from "@repo/files";
import {
  ask,
  Call,
  checkPerson,
  Database,
  forReader,
  type Refusal,
  rowsOf,
  staffReader,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { PublicationShelves, readShelves } from "../catalogue/categories.ts";
import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { nameOfPicture, sizeKey } from "../rules/products-file.ts";
import { tagsIn } from "../rules/tags.ts";
import { countStock } from "../stock/correct.ts";
import { standingOf } from "../stock/standing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { setPrices, showProductPrices } from "./product-prices.ts";

type ProductInFile = StaffInput<"shop.import_products">["products"][number];
type VariantInFile = ProductInFile["variants"][number];
type Done = StaffOutput<"shop.import_products">;

/** An item of a list in a draft, with whatever else it says. */
const Item = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
type Item = typeof Item.Type;
const Items = Schema.NullOr(Schema.Array(Item));
const readItems = (value: Json | undefined) =>
  Effect.map(
    Effect.orDie(Schema.decodeUnknownEffect(Items)(value ?? null)),
    (items) => items ?? [],
  );
const readPicture = Schema.decodeUnknownOption(
  Schema.Struct({ $image: Schema.Struct({ id: Schema.String }) }),
);

const plain = (text: string) => text.trim().toLowerCase();

const mostInList = 100;
/** The drafts in which a field has one of these values, or all of them. */
const listDrafts = Effect.fnUntraced(function* (collection: string, where: Row) {
  const [language] = (yield* Call).release.definition.languages;
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page: { readonly items: readonly Row[]; readonly nextCursor: string | null } = yield* ask(
      drafts,
      "list",
      { collection, language, where, orderBy: [], withPrivate: false, limit: mostInList, cursor },
    );
    rows.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
});

/** Gives a function that finds the product of the shop that a product of the file is, by its ID. */
const findKnown = Effect.fnUntraced(function* (products: readonly ProductInFile[]) {
  const [language] = (yield* Call).release.definition.languages;
  const slugs = products.flatMap(({ slug }) => slug ?? []);
  const titles = products.map(({ title }) => title);
  const [skus, withSlug, withTitle] = yield* Effect.all([
    draftsWithItem({
      collection: productsCollection,
      list: "variants",
      field: "sku",
      texts: products.flatMap(({ variants }) => variants.flatMap(({ sku }) => sku ?? [])),
    }),
    slugs.length ? listDrafts(productsCollection, { slug: { in: slugs } }) : Effect.succeed([]),
    listDrafts(productsCollection, { title: { in: titles } }),
  ]);
  const idsBy = (rows: readonly Row[], field: string, wanted: string) =>
    rows.flatMap((row) => (textOf(row[field]) === wanted ? [textOf(row["id"])] : []));

  return Effect.fnUntraced(function* ({ title, slug, variants }: ProductInFile) {
    const found = new Set(
      variants.flatMap(({ sku }) =>
        skus.flatMap(({ id, text }) => (sku && plain(sku) === text ? [id] : [])),
      ),
    );
    if (slug !== null) {
      for (const id of idsBy(withSlug, "slug", slug)) found.add(id);
      // An address from before a rename still leads to its product.
      const online = yield* ask(published, "find", {
        collection: productsCollection,
        by: { key: { slug } },
        language,
      });
      if (online) found.add(textOf(online["id"]));
    } else if (!found.size) for (const id of idsBy(withTitle, "title", title)) found.add(id);
    const [id = null, ...others] = found;
    return others.length ? yield* severalFit : id;
  });
});
const severalFit = staffRefusal("invalid", forStaff.said("import.several"));

interface Entry {
  readonly collection: string;
  readonly id: string;
}

const readRevision = rowsOf(Schema.Struct({ revision: Schema.String }));

const pendingRevision = Effect.fnUntraced(function* ({ collection, id }: Entry) {
  const { sql } = yield* Database;
  const [row] = yield* readRevision(sql`SELECT revision FROM shop_import_drafts
    WHERE collection = ${collection} AND entry = ${id}`);
  return row?.revision;
});

/** Publication and every staff edit get a new revision, so only the import's own draft can go live. */
const finishDraft = Effect.fnUntraced(function* (
  entry: Entry,
  revision: string,
  language: string,
  show: boolean,
) {
  const { sql } = yield* Database;
  const { collection, id } = entry;
  if (show) {
    yield* publish({ ...entry, revision, languages: [language] });
    yield* sql`DELETE FROM shop_import_drafts WHERE collection = ${collection} AND entry = ${id}`;
  } else {
    yield* sql`INSERT INTO shop_import_drafts (collection, entry, revision)
      VALUES (${collection}, ${id}, ${revision}) ON CONFLICT DO UPDATE SET revision = excluded.revision`;
  }
});

/** Finds categories by their names from the top, and makes those that aren't there. */
const findCategories = Effect.fnUntraced(function* (show: boolean) {
  const [language] = (yield* Call).release.definition.languages;
  const known = (yield* listDrafts(categoriesCollection, {})).map((row) => ({
    id: textOf(row["id"]),
    title: plain(textOf(row["title"])),
    parent: textOf(row["parentId"]) || null,
  }));
  const made: Done["categories"][number][] = [];
  const checked = new Set<string>();
  const idOf = Effect.fnUntraced(function* (path: readonly string[]) {
    let parent: string | null = null;
    for (const [depth, title] of path.entries()) {
      const named = known.filter((one) => one.title === plain(title));
      const inPlace = named.find((one) => one.parent === parent);
      // Whoever writes only "Knitwear" means the one inside of "Clothes", if there is no other.
      const only = path.length === 1 && named.length === 1 ? named[0] : undefined;
      const found = inPlace ?? only;
      if (found) {
        if (show && !checked.has(found.id)) {
          const entry = { collection: categoriesCollection, id: found.id };
          const revision = yield* pendingRevision(entry);
          if (revision && (yield* openDraft(entry, language)).revision === revision)
            yield* finishDraft(entry, revision, language, true);
          checked.add(found.id);
        }
        parent = found.id;
        continue;
      }
      const id = crypto.randomUUID();
      const { revision } = yield* saveDraft({
        collection: categoriesCollection,
        id,
        revision: null,
        language,
        values: { title, parentId: parent },
      });
      yield* finishDraft({ collection: categoriesCollection, id }, revision, language, show);
      known.push({ id, title: plain(title), parent });
      made.push({ id, name: path.slice(0, depth + 1).join(" > ") });
      parent = id;
    }
    return parent;
  });
  return {
    made,
    idOf,
    checkpoint: () => {
      const start = known.length;
      const count = made.length;
      return () => {
        known.length = start;
        made.length = count;
        checked.clear();
      };
    },
  };
});

const asBefore = ({ id, ...item }: Item): Item => ({
  id,
  ...Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null)),
});

/** The sizes of a product with what the file says of them. `ofFile` has the ID of each one that it names. */
const mergeVariants = Effect.fnUntraced(function* (
  before: readonly Item[],
  inFile: readonly VariantInFile[],
) {
  const known = yield* Effect.forEach(before, (item) =>
    Effect.map(readItems(item["options"]), (options) => ({
      item,
      options,
      key: sizeKey(
        options.map(({ name, value }) => ({ name: textOf(name), value: textOf(value) })),
      ),
    })),
  );
  const left = new Set(known);
  const take = (fits: (one: (typeof known)[number]) => boolean) => {
    const found = [...left].find(fits);
    if (found) left.delete(found);
    return found;
  };
  // All SKUs come first, so that a size which only has the same name doesn't take the place of one.
  const bySku = new Map(
    inFile.map((variant) => {
      const { sku } = variant;
      return [
        variant,
        sku ? take(({ item }) => plain(textOf(item["sku"])) === plain(sku)) : undefined,
      ];
    }),
  );
  const merged = inFile.map((variant) => {
    const { line, stock, price, recommended, options, ...facts } = variant;
    const key = sizeKey(options ?? []);
    const found = bySku.get(variant) ?? take((one) => one.key === key);
    const id = found?.item.id ?? crypto.randomUUID();
    const isOther = (name: string, value: Json) =>
      JSON.stringify(value) !==
      JSON.stringify(found?.item[name] ?? (name === "options" ? [] : null));
    const named = options?.map((option, at) => ({ ...found?.options[at], ...option }));
    const changes: Row = {
      ...Object.fromEntries(Object.entries(facts).filter((fact) => isOther(...fact))),
      ...(named && isOther("options", named) && { options: named }),
    };
    return {
      line,
      key: options ? key : (found?.key ?? key),
      stock,
      price,
      recommended,
      id,
      isChanged: !found || Object.keys(changes).length > 0,
      values: { ...(found && asBefore(found.item)), ...changes, id },
    };
  });
  const sizes = new Set<string>();
  for (const { key, line } of merged) {
    if (sizes.has(key))
      return yield* new RowsRefused({
        problems: [{ line, text: write(forStaff.said("import.sameSize"), yield* staffReader) }],
      });
    sizes.add(key);
  }
  const written = new Map(merged.map((one) => [one.id, one.values]));
  const isKnown = new Set(before.map(({ id }) => id));
  return {
    ofFile: merged,
    isChanged: merged.some(({ isChanged }) => isChanged),
    all: [
      ...before.map((item) => written.get(item.id) ?? asBefore(item)),
      ...merged.flatMap(({ id, values }) => (isKnown.has(id) ? [] : [values])),
    ],
  };
});

/** The pictures of a product as the file names them, and those that somebody still has to upload. */
const mergePictures = Effect.fnUntraced(function* (
  before: readonly Item[],
  inFile: NonNullable<ProductInFile["pictures"]>,
) {
  const files = yield* Files;
  const known = new Map(
    before.flatMap((item) => {
      const picture = readPicture(item["image"]);
      return picture._tag === "Some" ? [[picture.value.$image.id, item]] : [];
    }),
  );
  const described = yield* files.describe([...known.keys()], { private: false });
  const byName = new Map([...described.values()].map(({ id, name }) => [name, id]));
  const addresses = inFile.filter((one) => typeof one === "string");
  const ours = yield* files.idsAt(addresses);
  const missing: string[] = [];
  const pictures = inFile.flatMap((one): Row[] => {
    const id = typeof one === "string" ? (ours.get(one) ?? byName.get(nameOfPicture(one))) : one.id;
    if (id !== undefined) return [known.get(id) ?? { image: { $image: { id, alt: "" } } }];
    if (typeof one === "string") missing.push(one);
    return [];
  });
  return { pictures: pictures.length ? pictures : null, missing };
});

const priceVariants = Effect.fnUntraced(function* (
  product: string,
  variants: Effect.Success<ReturnType<typeof mergeVariants>>["ofFile"],
) {
  if (variants.every(({ price, recommended }) => price === undefined && recommended === undefined))
    return false;
  yield* checkPerson("prices.edit");
  const prices = yield* showProductPrices({ products: [product] });
  const known = new Map(prices.map((one) => [one.variant, one]));
  const changes = variants.flatMap(({ id, price, recommended }) => {
    const row = known.get(id);
    const changed = (["price", "recommended"] as const).flatMap((name) => {
      const from = row?.[name] ?? null;
      const to = name === "price" ? price : recommended;
      return to === undefined ||
        (from?.$money[0] === to?.$money[0] && from?.$money[1] === to?.$money[1])
        ? []
        : [[name, { from, to }] as const];
    });
    return changed.length ? [{ product, variant: id, ...Object.fromEntries(changed) }] : [];
  });
  if (changes.length) yield* setPrices({ changes });
  return changes.length > 0;
});

const readImportedStock = rowsOf(
  Schema.Struct({ variant: Schema.String, units: Schema.NullOr(Schema.Int) }),
);

/** Gives the sizes the stock that the file says, and answers for how many that was something else. */
const countVariants = Effect.fnUntraced(function* (
  product: string,
  variants: readonly { readonly id: string; readonly stock?: number | null | undefined }[],
) {
  const { sql } = yield* Database;
  const rows = yield* readImportedStock(sql`SELECT i.variant, i.units FROM shop_import_stock i
    JOIN shop_variants v ON v.id = i.variant WHERE v.product = ${product}`);
  const last = new Map(rows.map(({ variant, units }) => [variant, units]));
  const counts = variants.flatMap(({ id, stock }) =>
    stock === undefined || last.get(id) === stock ? [] : [{ variant: id, to: stock }],
  );
  if (!counts.length) return 0;
  yield* checkPerson("stock.edit");
  const known = yield* standingOf(counts.map(({ variant }) => variant));
  const changes = counts.map(({ variant, to }) => {
    const { onShelf: from = 0, revision = 0 } = known.get(variant) ?? {};
    return { product, variant, from, revision, to };
  });
  yield* countStock({ once: crypto.randomUUID(), changes, note: "Import" });
  yield* sql`INSERT INTO shop_import_stock (variant, units)
    SELECT value ->> 'variant', value ->> 'to' FROM json_each(${JSON.stringify(counts)}) WHERE true
    ON CONFLICT DO UPDATE SET units = excluded.units`;
  return changes.length;
});

type Problem = Done["products"][number]["problems"][number];
class RowsRefused extends Schema.TaggedError<RowsRefused, { readonly brand: unique symbol }>(
  "@repo/shop/RowsRefused",
)("RowsRefused", {
  problems: Schema.Array(Schema.Struct({ line: Schema.Int, text: Schema.String })),
}) {}

/** Says what is wrong with a draft beside the row that it came from. */
const besideRows = Effect.fnUntraced(function* (
  refusal: Refusal,
  { all, ofFile }: Effect.Success<ReturnType<typeof mergeVariants>>,
) {
  const { message, problems = [] } = forReader(refusal, yield* staffReader);
  const [first] = ofFile;
  const lineAt = (path: string) => {
    const [, place] = /^variants\.(\d+)/u.exec(path) ?? [];
    const id = all[Number(place) - 1]?.id;
    return (ofFile.find((one) => one.id === id) ?? first)?.line ?? 1;
  };
  return new RowsRefused({
    problems: problems.length
      ? problems.map(({ path, label, message: text }) => ({
          line: lineAt(path),
          text: `${label}: ${text}`,
        }))
      : [{ line: lineAt(""), text: message }],
  });
});

interface Before {
  readonly revision: string | null;
  readonly isCurrent: boolean;
  readonly values: Row;
}
type FindKnown = Effect.Success<ReturnType<typeof findKnown>>;
type Categories = Effect.Success<ReturnType<typeof findCategories>>;

const importOne = Effect.fnUntraced(function* (
  product: ProductInFile,
  findProduct: FindKnown,
  { idOf }: Categories,
  show: boolean,
) {
  const [language] = (yield* Call).release.definition.languages;
  const known = yield* findProduct(product);
  const id = known ?? crypto.randomUUID();
  const entry = { collection: productsCollection, id };
  const before: Before =
    known === null
      ? { revision: null, isCurrent: true, values: {} }
      : yield* openDraft(entry, language);
  const pending = before.revision !== null && (yield* pendingRevision(entry)) === before.revision;
  const writable = before.isCurrent || pending;
  const { title, slug, description, tags } = product;
  const previous = yield* readItems(before.values["variants"]);
  const variants = yield* mergeVariants(previous, product.variants);
  const pictures =
    writable && product.pictures
      ? yield* mergePictures(yield* readItems(before.values["images"]), product.pictures)
      : undefined;
  const categoryIds =
    writable && product.categories && (yield* Effect.forEach(product.categories, idOf));
  const tagsBefore = tagsIn(textOf(before.values["tags"])).join(", ") || null;
  const values: Row = {
    title,
    ...(variants.isChanged && { variants: variants.all }),
    ...(slug !== null && { slug }),
    ...(description !== undefined && { description }),
    ...(tags !== undefined && tags !== tagsBefore && { tags }),
    ...(pictures && { images: pictures.pictures }),
    ...(categoryIds && { categoryIds: categoryIds.length ? categoryIds : null }),
  };
  const { revision } = writable
    ? yield* saveDraft({
        ...entry,
        revision: before.revision,
        language,
        values,
      }).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.flatMap(besideRows(refusal, variants), Effect.fail),
        ),
      )
    : before;
  const existing = new Set(previous.map(({ id }) => id));
  const updating = writable
    ? variants.ofFile
    : variants.ofFile.filter(({ id }) => existing.has(id));
  const priced = yield* priceVariants(id, updating);
  const stock = yield* countVariants(id, updating);
  const changedDraft = revision !== before.revision;
  if (revision !== null && (changedDraft || (show && pending)))
    yield* finishDraft(entry, revision, language, show).pipe(
      Effect.catchTag("Refusal", (refusal) =>
        Effect.flatMap(besideRows(refusal, variants), Effect.fail),
      ),
    );
  const missing = pictures?.missing ?? [];
  const isSame = !changedDraft && !priced && !stock && !missing.length;
  return {
    id,
    did: known === null ? ("new" as const) : isSame ? ("same" as const) : ("changed" as const),
    published: show && (changedDraft || pending),
    problems: [],
    stock,
    pictures: missing,
  };
});

const importAll = Effect.fnUntraced(function* ({
  products,
  publish: show = false,
}: StaffInput<"shop.import_products">) {
  if (show) yield* checkPerson("products.publish");
  const findProduct = yield* findKnown(products);
  const categories = yield* findCategories(show);
  const reader = yield* staffReader;
  const refused = (problems: readonly Problem[]): Done["products"][number] => ({
    id: null,
    did: "refused",
    published: false,
    problems,
    stock: 0,
    pictures: [],
  });
  const [read, invalidate] = yield* Effect.cachedInvalidateWithTTL(readShelves, Infinity);
  const done = yield* Effect.forEach(products, (product) => {
    const rollback = categories.checkpoint();
    return importOne(product, findProduct, categories, show).pipe(
      Effect.provideService(PublicationShelves, { read, invalidate }),
      transaction,
      Effect.tapError(() => Effect.map(invalidate, rollback)),
      Effect.map((one): Done["products"][number] => one),
      Effect.catchTags({
        Refusal: ({ message, says }) =>
          Effect.succeed(
            refused([
              { line: product.variants[0]?.line ?? null, text: write(says ?? message, reader) },
            ]),
          ),
        RowsRefused: ({ problems }) => Effect.succeed(refused(problems)),
      }),
    );
  });
  return { products: done, categories: categories.made };
});

export const importProducts = (input: StaffInput<"shop.import_products">) =>
  transaction(importAll(input));

/** Imports them in a transaction that is always undone, so it finds all that an import would refuse. */
export const checkImport = (input: StaffInput<"shop.check_import">) => undone(importAll(input));
