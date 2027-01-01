import { hasExtraCells, readCsv } from "@repo/definition/csv";
import { decimalsOf, optionLabel, readDecimal } from "@repo/definition/values";
import { type WireMoney, wireMoney } from "@repo/definition/wire";

import { tagsIn } from "./tags.ts";

/*
 * A spreadsheet of products, with a row for each size. Studio and the command both read it here, so that
 * they find the same mistakes. Nothing here knows what the shop has already.
 */

/** What a column can be. The export writes the first name of each, and the others are those of other shops. */
export const columnNames = {
  title: ["Product", "Title", "Name", "Product title", "Product name"],
  slug: ["Address", "Handle", "Product handle", "Slug", "URL"],
  description: ["Description", "Body (HTML)", "Product description", "Body"],
  categories: ["Categories", "Category", "Collections", "Collection", "Product category", "Type"],
  tags: ["Tags", "Product tags"],
  option1: ["Option 1", "Option1 name", "Variant option 1 name"],
  value1: ["Value 1", "Option1 value", "Variant option 1 value"],
  option2: ["Option 2", "Option2 name", "Variant option 2 name"],
  value2: ["Value 2", "Option2 value", "Variant option 2 value"],
  option3: ["Option 3", "Option3 name", "Variant option 3 name"],
  value3: ["Value 3", "Option3 value", "Variant option 3 value"],
  price: ["Price", "Variant price"],
  recommended: ["Recommended price", "MRP", "RRP", "MSRP"],
  stock: ["Stock", "Quantity", "Inventory", "Variant inventory qty", "Variant inventory quantity"],
  sku: ["SKU", "Variant SKU"],
  barcode: ["Barcode", "Variant barcode", "EAN", "UPC", "GTIN"],
  grams: ["Weight in grams", "Grams", "Variant grams", "Variant weight", "Weight"],
  hsCode: ["HS code", "HSN code", "HSN", "Variant HS code", "Product HS code"],
  taxClass: ["Kind of goods", "Tax class"],
  pictures: [
    "Pictures",
    "Images",
    "Image",
    "Image src",
    "Product image 1 URL",
    "Product thumbnail",
  ],
} as const;
export type ProductColumn = keyof typeof columnNames;

const plain = (name: string) => name.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, "");
const meanings = new Map(
  // SAFETY: These are the keys of `columnNames`, which `Object.entries` gives as texts.
  Object.entries(columnNames).flatMap(([column, names]) =>
    names.map((name) => [plain(name), column as ProductColumn] as const),
  ),
);

/** What a mistake is, for whoever says it in the reader's language. */
export type ProductMistake =
  | "extra_cells"
  | "no_name"
  | "no_price"
  | "not_a_price"
  | "not_a_number"
  | "same_size"
  | "same_sku";
interface Mistake {
  /** The number of the row in the file. */
  readonly line: number;
  readonly column: ProductColumn | null;
  readonly is: ProductMistake;
  /** What stands there. */
  readonly value: string;
}

/** Without a key, the file has no such column, and `null` is an empty cell. */
export interface FileVariant {
  readonly line: number;
  readonly options?: readonly { readonly name: string; readonly value: string }[];
  readonly price?: WireMoney | null;
  readonly recommended?: WireMoney | null;
  /** `null` if it never runs out. An empty cell says nothing, so that nobody clears a number by mistake. */
  readonly stock?: number | null;
  readonly sku?: string | null;
  readonly barcode?: string | null;
  readonly grams?: number | null;
  readonly hsCode?: string | null;
  readonly taxClass?: string | null;
}
export interface FileProduct {
  readonly title: string;
  readonly slug: string | null;
  /** As it stands there, which can be HTML. */
  readonly description?: string | null;
  /** Each as the names from the top, such as `["Clothes", "Knitwear"]`. */
  readonly categories?: readonly (readonly string[])[];
  readonly tags?: string | null;
  readonly pictures?: readonly string[];
  readonly variants: readonly FileVariant[];
}

interface ProductsFile {
  /** What stands in the first line. */
  readonly names: readonly string[];
  readonly columns: readonly (ProductColumn | null)[];
  readonly products: readonly FileProduct[];
  readonly mistakes: readonly Mistake[];
}

/** Guesses what each column of the first line is. One that nobody knows is `null`. */
export function guessColumns(names: readonly string[]): readonly (ProductColumn | null)[] {
  const taken = new Set<ProductColumn>();
  return names.map((name) => {
    const found = meanings.get(plain(name));
    if (!found || taken.has(found)) return null;
    taken.add(found);
    return found;
  });
}

/** Only a mark for the shop's currency may be left off an amount. */
function currencyMarks(currency: string) {
  const symbol = new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  })
    .formatToParts(0)
    .find(({ type }) => type === "currency")?.value;
  const marks = [currency];
  if (symbol) marks.push(symbol);
  if (currency === "INR" || currency === "MUR") marks.push("Rs.", "Rs");
  return (text: string) => {
    for (const mark of marks) {
      if (text.startsWith(mark)) return text.slice(mark.length).trim();
      if (text.endsWith(mark)) return text.slice(0, -mark.length).trim();
    }
    return text;
  };
}

/** Divides names at a sign. One that belongs to a name has a backslash before it. */
const divide = (text: string, sign: "," | ">") =>
  text.split(new RegExp(`(?<!\\\\)${sign}`, "u")).flatMap((part) => part.trim() || []);
const unescaped = (name: string) => name.replaceAll(/\\([,>])/gu, "$1");

/** What a picture is called at the end of its address. Pakshi knows it again by that. */
export function nameOfPicture(source: string) {
  const [path = ""] = source.split(/[?#]/u);
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** A waist of 30 and length of 32 is distinct from a waist of 32 and length of 30. */
export const sizeKey = (options: NonNullable<FileVariant["options"]>) =>
  JSON.stringify(
    options
      .map(({ name, value }) =>
        JSON.stringify([name.trim().toLowerCase(), value.trim().toLowerCase()]),
      )
      .toSorted(),
  );

const places = [1, 2, 3] as const;
const endless = new Set(["∞", "unlimited", "endless", "illimité"]);

/**
 * Reads the products of a file. `columns` says what each column is, in the place of the guess. The first
 * row of a product that says something about it counts, and the others can leave it empty.
 */
export function readProductsFile(
  text: string,
  {
    currency,
    columns,
  }: { readonly currency: string; readonly columns?: readonly (ProductColumn | null)[] },
): ProductsFile {
  const { rows, hasDecimalComma } = readCsv(text);
  const [heading, ...others] = rows;
  const names = heading?.cells ?? [];
  const known = columns ?? guessColumns(names);
  const has = (column: ProductColumn) => known.includes(column);
  const mistakes: Mistake[] = [];

  for (const { line, cells } of others)
    if (hasExtraCells(cells, names.length))
      mistakes.push({ line, column: null, is: "extra_cells", value: "" });

  const lines = others.map(({ line, cells }) => ({
    line,
    cellOf: (column: ProductColumn) => cells[known.indexOf(column)] ?? "",
  }));
  type Line = (typeof lines)[number];

  // Shopify writes the handle in every row, and others leave all but the first one empty.
  let last = "";
  const grouped = Map.groupBy(lines, ({ cellOf }) => {
    last = (cellOf("slug") || cellOf("title")).toLowerCase() || last;
    return last;
  });

  const decimals = decimalsOf(currency);
  const withoutCurrency = currencyMarks(currency);
  const language = hasDecimalComma ? "de" : "en";
  const skus = new Set<string>();
  const readVariant = ({ line, cellOf }: Line, optionNames: readonly (string | null)[]) => {
    const report = (column: ProductColumn, is: ProductMistake) =>
      mistakes.push({ line, column, is, value: cellOf(column) });
    const text = <Name extends "sku" | "barcode" | "hsCode" | "taxClass">(name: Name) =>
      has(name) ? { [name]: cellOf(name) || null } : {};
    const price = (column: "price" | "recommended") => {
      const cell = cellOf(column);
      if (!cell && column === "price") report(column, "no_price");
      const minor = readDecimal(withoutCurrency(cell), decimals, language)?.units;
      if (minor !== undefined && minor >= 0 && Number.isSafeInteger(minor))
        return wireMoney(minor, currency);
      if (cell) report(column, "not_a_price");
      return null;
    };
    const number = (name: "stock" | "grams") => {
      const found = readDecimal(cellOf(name), name === "grams" ? 6 : 0, language)?.value;
      if (
        found !== undefined &&
        found >= 0 &&
        (name === "grams" ? Number.isFinite(found) : Number.isSafeInteger(found))
      )
        return found;
      if (cellOf(name)) report(name, "not_a_number");
      return null;
    };

    const sku = cellOf("sku").toLowerCase();
    if (skus.has(sku)) report("sku", "same_sku");
    if (sku) skus.add(sku);
    const variant: FileVariant = {
      line,
      ...(has("value1") && {
        options: places.flatMap((at) => {
          const value = cellOf(`value${at}`);
          // Shopify writes this for a product that comes in one kind.
          if (!value || value === "Default Title") return [];
          return [{ name: optionNames[at - 1] ?? `Option ${at}`, value }];
        }),
      }),
      ...(has("price") && { price: price("price") }),
      ...(has("recommended") && { recommended: price("recommended") }),
      ...(cellOf("stock") && {
        stock: endless.has(cellOf("stock").toLowerCase()) ? null : number("stock"),
      }),
      ...text("sku"),
      ...text("barcode"),
      ...(has("grams") && { grams: number("grams") }),
      ...text("hsCode"),
      ...text("taxClass"),
    };
    return variant;
  };

  const products = [...grouped.values()].map((group): FileProduct => {
    const [first] = group;
    const say = (column: ProductColumn) =>
      group.map(({ cellOf }) => cellOf(column)).find(Boolean) ?? null;
    const title = say("title");
    if (title === null && first)
      mistakes.push({ line: first.line, column: "title", is: "no_name", value: "" });
    // A row of Shopify that only has one more picture is no size.
    const sizes = group.filter(
      ({ cellOf }, index) => index === 0 || cellOf("price") || cellOf("sku") || cellOf("value1"),
    );
    // The names of the options can stand in the first row only.
    const optionNames = places.map((at) => say(`option${at}`));
    const variants = sizes.map((line) => readVariant(line, optionNames));
    const seen = new Set<string>();
    for (const { line, options, sku } of variants) {
      if (!options && sku) continue;
      const key = sizeKey(options ?? []);
      const size = optionLabel((options ?? []).map(({ value }) => value));
      if (seen.has(key)) mistakes.push({ line, column: "value1", is: "same_size", value: size });
      seen.add(key);
    }
    return {
      title: title ?? "",
      slug: say("slug"),
      ...(has("description") && { description: say("description") }),
      ...(has("categories") && {
        categories: divide(say("categories") ?? "", ",").map((path) =>
          divide(path, ">").map(unescaped),
        ),
      }),
      ...(has("tags") && { tags: tagsIn(say("tags")).join(", ") || null }),
      ...(has("pictures") && {
        pictures: [
          ...new Set(
            group.flatMap(({ cellOf }) =>
              cellOf("pictures")
                .split(/\s*[,;\n]\s*(?=https?:)|,\s+/u)
                .flatMap((one) => one.trim() || []),
            ),
          ),
        ],
      }),
      variants,
    };
  });
  return {
    names,
    columns: known,
    products,
    mistakes: mistakes.toSorted((one, other) => one.line - other.line),
  };
}
