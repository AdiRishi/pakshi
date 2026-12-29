import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkRows,
  Database,
  isOneOf,
  pageSize,
  readPage,
  Refusal,
  rowsOf,
} from "@repo/module/runtime";
import { wordsOf } from "@repo/search";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { stock } from "../contract/stock.ts";
import { heldByOthers } from "../orders/held.ts";
import { available, itemSupply } from "./free.ts";
import { presentItems } from "./levels.ts";
import { stockReasons } from "./reasons.ts";
import { findStanding, presentStanding } from "./standing.ts";
import { stockSettings } from "./warnings.ts";

export const stockOf = Effect.fn("stock.of")(function* ({ products }: InputOf<typeof stock, "of">) {
  const { sql } = yield* Database;
  const { items, placeOf } = yield* presentStanding(
    yield* findStanding(isOneOf(sql, "v.product", products)),
  );
  return items.toSorted((one, other) => placeOf(one) - placeOf(other));
});

const checkVariants = checkRows(Schema.Struct({ id: Schema.String }));

const likeStart = (word: string) => `% ${word.replaceAll(/[%_\\]/gu, "\\$&")}%`;

/** Finds the variants with these words in their name, their options, their SKU or their barcode. */
export const variantsNamed = Effect.fnUntraced(function* (search: string | null) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const typed = search?.trim() ?? "";
  const words = wordsOf(typed, language);
  // Signs without a word find nothing.
  if (typed && !words.length) return sql`0`;
  return sql.and([
    sql`1`,
    ...words.map(
      (word) => sql`found_by || ' ' || coalesce(barcode, '') LIKE ${likeStart(word)} ESCAPE '\\'`,
    ),
  ]);
});

export const listStock = Effect.fn("stock.list")(function* ({
  show,
  search,
  ...asked
}: InputOf<typeof stock, "list">) {
  const { sql } = yield* Database;
  const typed = search?.trim() ?? "";
  const isWanted = {
    expected: sql`id IN (SELECT c.variant FROM shop_components c JOIN shop_expected e ON e.item=c.item WHERE e.received IS NULL)`,
    all: sql`on_sale = 1`,
    out: sql`on_sale = 1 AND stock IS NOT NULL AND ${yield* available} <= 0`,
    low: sql`on_sale = 1 AND stock IS NOT NULL AND (counted = 0 OR low_since IS NOT NULL)`,
    warnings: sql`on_sale = 1 AND stock IS NOT NULL AND low_since IS NOT NULL`,
  }[show];
  const [text, values] = sql`${isWanted} AND ${yield* variantsNamed(search)}`.compile();
  const byName = [
    { value: "title COLLATE NOCASE", is: "text", direction: "asc" },
    { value: "product", is: "text", direction: "asc" },
    { value: "place", is: "number", direction: "asc" },
    { value: "id", is: "text", direction: "asc" },
  ] as const;
  const page = yield* readPage({
    limit: yield* checkLimit(asked.limit),
    cursor: asked.cursor,
    total: asked.total,
    columns: "id",
    from: "shop_variants v",
    where: { text, values },
    order:
      show === "all"
        ? byName
        : [
            { value: "counted", is: "number", direction: "asc" },
            { value: "stock", is: "number", direction: "asc" },
            ...byName,
          ],
    list: ["shop_variants", show, typed],
  });
  const ids = (yield* checkVariants(page.rows)).map(({ id }) => id);
  const { items } = yield* presentStanding(yield* findStanding(isOneOf(sql, "v.id", ids)));
  const byVariant = new Map(items.map((item) => [item.variant, item]));
  return {
    usual: (yield* stockSettings).low_at,
    items: ids.flatMap((id) => byVariant.get(id) ?? []),
    nextCursor: page.nextCursor,
    total: page.total,
    seen: page.seen,
  };
});

/** Physical items, where `listStock` has what a shop sells. */
export const listItems = Effect.fn("stock.items")(function* ({
  show,
  search,
  location,
  ids,
  ...asked
}: InputOf<typeof stock, "items">) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const typed = search?.trim() ?? "";
  const words = wordsOf(typed, language);
  const isSold = sql`EXISTS (SELECT 1 FROM shop_components c JOIN shop_variants u ON u.id=c.variant
    WHERE c.item=i.id AND u.on_sale=1)`;
  const at = (column: string) =>
    location === undefined ? sql`` : sql`AND ${sql.literal(column)}=${location}`;
  const arrives = sql`(EXISTS (SELECT 1 FROM shop_expected e
      WHERE e.item=i.id AND e.received IS NULL ${at("e.location")})
    OR EXISTS (SELECT 1 FROM shop_transfer_lines x JOIN shop_transfers t ON t.id=x.transfer
      WHERE x.item=i.id AND x.remaining>0 ${at("t.destination")}))`;
  const isThere = sql`EXISTS (SELECT 1 FROM shop_levels s
    WHERE s.item=i.id AND s.on_shelf<>0 ${at("s.location")})`;
  const isUsed = sql`(${isSold} OR i.name IS NOT NULL OR ${isThere} OR ${arrives})`;
  const isWanted = {
    all: isUsed,
    expected: arrives,
    uncounted:
      location === undefined
        ? sql`${isUsed} AND i.stock IS NOT NULL AND i.counted=0`
        : sql`${isUsed} AND i.stock IS NOT NULL AND NOT EXISTS (SELECT 1 FROM shop_levels s
            WHERE s.item=i.id AND s.revision>0 ${at("s.location")})`,
    out: sql`${isSold} AND i.counted=1 AND i.stock IS NOT NULL
      AND ${yield* itemSupply}-${yield* heldByOthers("stock", "i.id", null)}<=0`,
    low: sql`${isSold} AND i.counted=1 AND i.stock IS NOT NULL
      AND i.stock<coalesce(v.low_at,(SELECT low_at FROM shop_stock_settings))`,
  }[show];
  const isFound =
    typed && !words.length
      ? sql`0`
      : sql.and([
          sql`1`,
          ...words.map(
            (word) => sql`(' '||coalesce(i.name,'') LIKE ${likeStart(word)} ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM shop_components c JOIN shop_variants u ON u.id=c.variant
                WHERE c.item=i.id AND coalesce(u.found_by,'')||' '||coalesce(u.barcode,'')
                  LIKE ${likeStart(word)} ESCAPE '\\'))`,
          ),
        ]);
  const isHere =
    location === undefined || show === "uncounted" ? sql`1` : sql`(${isThere} OR ${arrives})`;
  const [text, values] = (
    ids === undefined
      ? sql`${isWanted} AND ${isHere} AND ${isFound}`
      : sql`${isOneOf(sql, "i.id", ids)} AND ${isFound}`
  ).compile();
  const byName = [
    { value: "coalesce(i.name,v.title,'') COLLATE NOCASE", is: "text", direction: "asc" },
    { value: "coalesce(v.product,'')", is: "text", direction: "asc" },
    { value: "coalesce(v.place,0)", is: "number", direction: "asc" },
    { value: "i.id", is: "text", direction: "asc" },
  ] as const;
  const page = yield* readPage({
    limit: yield* checkLimit(asked.limit),
    cursor: asked.cursor,
    total: asked.total,
    columns: "i.id",
    from: "shop_items i LEFT JOIN shop_variants v ON v.id=i.id",
    scanOnce: true,
    where: { text, values },
    order:
      show === "low" || show === "out"
        ? [{ value: "i.stock", is: "number", direction: "asc" }, ...byName]
        : byName,
    list: ["shop_items", show, typed, location ?? null, ids ?? null],
  });
  return {
    usual: (yield* stockSettings).low_at,
    items: yield* presentItems((yield* checkVariants(page.rows)).map(({ id }) => id)),
    nextCursor: page.nextCursor,
    total: page.total,
    seen: page.seen,
  };
});

const readMoves = rowsOf(
  Schema.Struct({
    id: Schema.Int,
    item: Schema.String,
    location: Schema.NullOr(Schema.String),
    source: Schema.NullOr(Schema.String),
    reason: Schema.Literals(stockReasons),
    units: Schema.Int,
    free: Schema.NullOr(Schema.Int),
    order_id: Schema.NullOr(Schema.String),
    number: Schema.NullOr(Schema.Int),
    note: Schema.NullOr(Schema.String),
    at: Schema.Int,
    by: Schema.NullOr(Schema.String),
  }),
);

export const stockHistory = Effect.fn("stock.history")(function* ({
  variant,
  item,
  cursor,
}: InputOf<typeof stock, "history">) {
  const { sql } = yield* Database;
  if ((variant === undefined) === (item === undefined))
    return yield* new Refusal({
      code: "invalid",
      message: "Choose either a stock item or a variant.",
    });
  const rows =
    yield* readMoves(sql`SELECT m.id,m.item,m.location,m.source, m.reason, m.units, m.free, m.order_id, o.number,
      m.note, m.at, m.by
    FROM shop_stock_moves m LEFT JOIN shop_orders o ON o.id = m.order_id
    WHERE ${item !== undefined ? sql`m.item=${item}` : sql`m.item IN (SELECT item FROM shop_components WHERE variant=${variant ?? null})`} AND (${cursor} IS NULL OR m.id < ${cursor})
    ORDER BY m.id DESC LIMIT ${pageSize + 1}`);
  const items = rows.slice(0, pageSize);
  return {
    items: items.map(({ order_id: order, number, ...move }) => ({
      ...move,
      order: order === null ? null : { id: order, number: number === null ? null : String(number) },
    })),
    nextCursor: rows.length > pageSize ? (items.at(-1)?.id ?? null) : null,
  };
});
