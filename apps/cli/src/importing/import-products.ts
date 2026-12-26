import { categoriesCollection, productsCollection } from "@repo/definition";
import { readHtml } from "@repo/formatted-text";
import {
  type FileProduct,
  nameOfPicture,
  type ProductMistake,
  readProductsFile,
} from "@repo/shop/products-file";
import type { Input, Output, StaffCall, StaffClient } from "@repo/staff-client";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { ask, ImportStopped } from "./ask.ts";
import { refuseMistakes } from "./check.ts";
import type { Target } from "./convert.ts";
import { lookAtFile, openFile } from "./files.ts";
import type { Mistake } from "./read-folder.ts";
import { TableUnreadable } from "./read-table.ts";
import { readText } from "./read-text.ts";

type ToImport = Input<StaffCall, "shop.import_products">["products"][number];
type Done = Output<StaffCall, "shop.import_products">["products"][number];

interface Draft {
  readonly id: string;
  readonly revision: string;
}

const fileName = "products.csv";
const atOnce = 25;

/** The spreadsheet of the folder, or `null` if it has none. */
export const readProducts = Effect.fnUntraced(function* (folder: string) {
  const path = (yield* Path.Path).join(folder, fileName);
  if (!(yield* (yield* FileSystem.FileSystem).exists(path))) return null;
  return yield* readText(path).pipe(
    Effect.mapError(({ message }) => new TableUnreadable({ reason: `${fileName} ${message}` })),
  );
});

const says: Record<ProductMistake, string> = {
  no_name: "has no name of a product. Write it into the column Product.",
  no_price: "has no price.",
  not_a_price: "has a price that isn't an amount",
  not_a_number: "has something else than a number",
  same_size: "has the same size as another row of this product",
  same_sku: "has the SKU of another row",
};

const isElsewhere = (source: string) => /^https?:\/\//u.test(source);

const toImport = ({ description, ...product }: FileProduct): ToImport => ({
  ...product,
  ...(description !== undefined && {
    description: description === null ? null : { $text: { document: readHtml(description, {}) } },
  }),
});

interface Importing {
  readonly staff: StaffClient;
  readonly target: Target;
  readonly folder: string;
  readonly publish: boolean;
  readonly dryRun: boolean;
  readonly report: (step: string) => Effect.Effect<void>;
}

/** The picture behind an address, or `null` if it can't be had. */
const download = (source: string) =>
  Effect.tryPromise(async () => {
    const response = await fetch(source);
    if (!response.ok) return null;
    const blob = await response.blob();
    return new File([blob], nameOfPicture(source), { type: blob.type });
  }).pipe(Effect.orElseSucceed(() => null));

/** Imports a spreadsheet of products. Nothing changes before all of it is right. */
export const importProducts = Effect.fn("importProducts")(function* (
  text: string,
  { staff, target, folder, publish, dryRun, report }: Importing,
) {
  const { variants } = target.fields;
  const price = variants?.kind === "list" ? variants.fields["price"] : undefined;
  if (price?.kind !== "money") return yield* Effect.die(new Error("A size has no price."));
  const read = readProductsFile(text, { currency: price.currency });
  const products = read.products.map(toImport);
  const mistakes: Mistake[] = read.mistakes.map(({ line, is, value }) => ({
    file: `${fileName} line ${line}`,
    text: says[is] + (value ? `: "${value}".` : ""),
  }));

  /** Sends them in groups, one after the other, because visitors wait for the same database. */
  const inTurn = Effect.fnUntraced(function* <E, R>(
    doing: string,
    send: (
      some: readonly ToImport[],
    ) => Effect.Effect<Output<StaffCall, "shop.import_products">, E, R>,
  ) {
    const done: Done[] = [];
    const categories = new Map<string, Draft>();
    for (const some of Arr.chunksOf(products, atOnce)) {
      const answer = yield* send(some);
      done.push(...answer.products);
      for (const { name, ...draft } of answer.categories) categories.set(name, draft);
      yield* report(`${doing} ${done.length} of ${products.length}`);
    }
    return { done, categories };
  });

  // A file that can't be read well would only be refused for the same reasons again.
  yield* refuseMistakes(mistakes);
  const checked = yield* inTurn("Checked", (some) =>
    ask(() => staff.call("shop.check_import", { products: some })),
  );
  for (const { problems } of checked.done)
    for (const { line, text: problem } of problems)
      mistakes.push({ file: line === null ? fileName : `${fileName} line ${line}`, text: problem });
  const missing = new Set(checked.done.flatMap(({ pictures }) => pictures));
  for (const name of missing) {
    if (isElsewhere(name)) continue;
    const found = yield* lookAtFile(folder, name);
    if (!found) mistakes.push({ file: name, text: "isn't in the folder, and a product names it." });
    else if (found.notAPicture !== null) mistakes.push({ file: name, text: found.notAPicture });
  }
  yield* refuseMistakes(mistakes);

  const unknown = read.names.filter((name, at) => name && !read.columns[at]);
  const remarks: string[] = unknown.length
    ? [`Nobody knows what these columns are, so they were left out: ${unknown.join(", ")}.`]
    : [];
  const uploaded = new Map<string, string | null>();
  const upload = Effect.fnUntraced(function* (source: string) {
    if (uploaded.has(source)) return;
    const found = isElsewhere(source) ? undefined : yield* lookAtFile(folder, source);
    const file = found ? yield* openFile(found) : yield* download(source);
    const id = file
      ? yield* ask(() =>
          staff.upload(file, { accepts: { image: true, types: null, maxMb: null } }),
        ).pipe(
          Effect.map((one) => one.id),
          Effect.catchTag("ImportRefused", () => Effect.succeed(null)),
        )
      : null;
    if (id === null)
      remarks.push(`${source} isn't a picture that Pakshi can load, so it was left out.`);
    uploaded.set(source, id);
  });

  const { done, categories } = dryRun
    ? checked
    : yield* inTurn(
        "Imported",
        Effect.fnUntraced(function* (some) {
          const named = some.flatMap(({ pictures = [] }) => pictures);
          yield* Effect.forEach(
            new Set(
              named.filter((one) => typeof one === "string").filter((one) => missing.has(one)),
            ),
            upload,
            { concurrency: 6 },
          );
          const ready = some.map(({ pictures, ...product }) => ({
            ...product,
            ...(pictures && {
              pictures: pictures.flatMap((one) => {
                const id = typeof one === "string" ? uploaded.get(one) : undefined;
                return id === null ? [] : [id === undefined ? one : { id }];
              }),
            }),
          }));
          const answer = yield* ask(() => staff.call("shop.import_products", { products: ready }));
          const refused = answer.products.flatMap(({ problems }) => problems)[0];
          if (refused)
            return yield* new ImportStopped({
              reason: `${fileName} line ${refused.line ?? 1} can't be imported. ${refused.text}`,
            });
          return answer;
        }),
      );

  const titles = products.map(({ title }) => title);
  const namesOf = (did: Done["did"]) => titles.filter((_, at) => done[at]?.did === did);
  const toPublish = done.flatMap(({ id, revision, did, isOnline }, at) =>
    publish && !(did === "same" && isOnline) ? [{ id, revision, title: titles[at] ?? "" }] : [],
  );
  const published: string[] = [];
  if (dryRun) published.push(...toPublish.map(({ title }) => title));
  else if (publish) {
    const [language] = target.languages;
    const show = (collection: string, draft: Draft, name: string) =>
      ask(() =>
        staff.call("content.publish", { collection, ...draft, languages: [language] }),
      ).pipe(
        Effect.as(true),
        Effect.catchTag("ImportRefused", ({ message }) => {
          remarks.push(`${name} stays a draft. ${message}`);
          return Effect.succeed(false);
        }),
      );
    for (const [name, draft] of categories) yield* show(categoriesCollection, draft, name);
    for (const { id, revision, title } of toPublish)
      if (
        id !== null &&
        revision !== null &&
        (yield* show(productsCollection, { id, revision }, title))
      )
        published.push(title);
  }
  return {
    made: target.made,
    uninvited: 0,
    moderated: false,
    new: namesOf("new"),
    changed: namesOf("changed"),
    same: namesOf("same"),
    left: [],
    published,
    remarks,
  };
});
